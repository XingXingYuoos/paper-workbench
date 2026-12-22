using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PaperWorkbenchDesktop
{
    internal static class NativeJob
    {
        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        public static IntPtr CreateKillOnCloseJob()
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;

            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)size);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
            return job;
        }

        public static void Attach(IntPtr job, Process proc)
        {
            if (job != IntPtr.Zero && proc != null && !proc.HasExited)
            {
                AssignProcessToJobObject(job, proc.Handle);
            }
        }

        public static void DisposeJob(IntPtr job)
        {
            if (job != IntPtr.Zero)
            {
                CloseHandle(job);
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_BORDER_COLOR = 34;
        private const int DWMWA_CAPTION_COLOR = 35;
        private const int DWMWA_TEXT_COLOR = 36;

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private readonly WebView2 _webView;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly StringBuilder _stderrTail = new StringBuilder();
        private readonly object _logLock = new object();
        private readonly string _smokeLogPath;
        private readonly bool _smokeMode;

        private Process _backendProc;
        private IntPtr _jobHandle = IntPtr.Zero;
        private string _backendUrl;
        private bool _closingDone = false;

        public MainForm(bool smokeMode, string smokeLogPath)
        {
            _smokeMode = smokeMode;
            _smokeLogPath = smokeLogPath;

            Text = "Paper Workbench · 三七弦";
            BackColor = Color.FromArgb(245, 245, 247);
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1460, 920);
            MinimumSize = new Size(1024, 680);

            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null) Icon = exeIcon;
            }
            catch { }

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(245, 245, 247);
            Controls.Add(_webView);

            Shown += OnFormShown;
            FormClosing += OnFormClosing;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyWindowTheme("light");
        }

        private void ApplyWindowTheme(string theme)
        {
            try
            {
                string t = (theme ?? "light").Trim().ToLowerInvariant();
                if (t == "dark")
                {
                    int darkOn = 1;
                    int captionDark = 0x001F1C1C;    // #1C1C1F macOS Graphite Dark (BGR)
                    int textLight = 0x00F5F2F2;      // #F2F2F5 crisp light title text (BGR)
                    int borderDark = 0x00332F2F;     // #2F2F33 hairline border (BGR)
                    BackColor = Color.FromArgb(17, 17, 19);
                    if (_webView != null) _webView.DefaultBackgroundColor = Color.FromArgb(17, 17, 19);
                    DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkOn, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref captionDark, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_TEXT_COLOR, ref textLight, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_BORDER_COLOR, ref borderDark, sizeof(int));
                }
                else if (t == "warm")
                {
                    int darkOff = 0;
                    int captionWarm = 0x00EAF2F6;    // #F6F2EA warm porcelain paper (BGR)
                    int textWarm = 0x001A1F23;       // #231F1A warm charcoal ink (BGR)
                    int borderWarm = 0x00D3DFE5;     // #E5DFD3 warm silver border (BGR)
                    BackColor = Color.FromArgb(242, 237, 228);
                    if (_webView != null) _webView.DefaultBackgroundColor = Color.FromArgb(242, 237, 228);
                    DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkOff, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref captionWarm, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_TEXT_COLOR, ref textWarm, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_BORDER_COLOR, ref borderWarm, sizeof(int));
                }
                else
                {
                    int darkOff = 0;
                    int captionWhite = 0x00FFFFFF;   // #FFFFFF pure porcelain titlebar (overrides OS accent color)
                    int textInk = 0x001F1D1D;        // #1D1D1F titanium charcoal text & glyphs (BGR)
                    int borderHairline = 0x00EAE5E5; // #E5E5EA neutral silver hairline border (BGR)
                    BackColor = Color.FromArgb(245, 245, 247);
                    if (_webView != null) _webView.DefaultBackgroundColor = Color.FromArgb(245, 245, 247);
                    DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkOff, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref captionWhite, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_TEXT_COLOR, ref textInk, sizeof(int));
                    DwmSetWindowAttribute(Handle, DWMWA_BORDER_COLOR, ref borderHairline, sizeof(int));
                }
            }
            catch { }
        }

        private async void OnFormShown(object sender, EventArgs e)
        {
            try
            {
                _backendUrl = await Task.Run((Func<string>)StartPythonBackend);
                await InitWebViewAndNavigateAsync(_backendUrl);
            }
            catch (Exception ex)
            {
                WriteSmokeResult("ERROR: " + ex.Message);
                if (!_smokeMode)
                {
                    MessageBox.Show(
                        this,
                        "Paper Workbench 启动失败：\n\n" + ex.Message,
                        "Paper Workbench",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
                Close();
            }
        }

        private string ResolvePythonExecutable(string baseDir)
        {
            string[] candidates = new string[]
            {
                Path.Combine(baseDir, "runtime", "pythonw.exe"),
                Path.Combine(baseDir, "runtime", "python.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Python", "Python314", "pythonw.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Python", "Python313", "pythonw.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Python", "Python312", "pythonw.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Python", "Python311", "pythonw.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Python", "Python310", "pythonw.exe")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            string[] names = new string[] { "pythonw.exe", "python.exe" };
            for (int n = 0; n < names.Length; n++)
            {
                for (int d = 0; d < dirs.Length; d++)
                {
                    try
                    {
                        string p = Path.Combine(dirs[d].Trim(), names[n]);
                        if (File.Exists(p)) return p;
                    }
                    catch { }
                }
            }
            throw new InvalidOperationException("未找到 Python 3.10+ 运行时（pythonw.exe / python.exe）。请确认系统已安装 Python 3 或随包放置 runtime 目录。");
        }

        private string StartPythonBackend()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appDir = Path.Combine(baseDir, "app");
            string serverPy = Path.Combine(appDir, "server.py");
            if (!File.Exists(serverPy))
            {
                throw new FileNotFoundException("未找到后端主程序：" + serverPy);
            }

            string pythonExe = ResolvePythonExecutable(baseDir);
            _jobHandle = NativeJob.CreateKillOnCloseJob();

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = pythonExe;
            psi.Arguments = string.Format("-u \"{0}\" --host 127.0.0.1 --port 0 --desktop-mode", serverPy);
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["PYTHONUTF8"] = "1";
            psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";

            Process proc = new Process();
            proc.StartInfo = psi;
            proc.EnableRaisingEvents = true;

            ManualResetEventSlim readyEvent = new ManualResetEventSlim(false);
            string readyUrl = null;
            Regex readyRx = new Regex(@"^READY\s+(http://127\.0\.0\.1:\d+)\s*$");

            proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs ev)
            {
                if (ev.Data == null) return;
                Match m = readyRx.Match(ev.Data.Trim());
                if (m.Success && readyUrl == null)
                {
                    readyUrl = m.Groups[1].Value;
                    readyEvent.Set();
                }
            };
            proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs ev)
            {
                if (ev.Data == null) return;
                lock (_logLock)
                {
                    if (_stderrTail.Length > 4000) _stderrTail.Remove(0, _stderrTail.Length - 2000);
                    _stderrTail.AppendLine(ev.Data);
                }
            };

            if (!proc.Start())
            {
                throw new InvalidOperationException("无法启动 Python 本地服务进程。");
            }

            _backendProc = proc;
            NativeJob.Attach(_jobHandle, proc);
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            bool signaled = readyEvent.Wait(20000);
            if (!signaled || string.IsNullOrEmpty(readyUrl))
            {
                string errText;
                lock (_logLock) { errText = _stderrTail.ToString().Trim(); }
                throw new TimeoutException("本地服务未能在 20 秒内就绪。" + (string.IsNullOrEmpty(errText) ? "" : "\n" + errText));
            }
            return readyUrl;
        }

        private async Task InitWebViewAndNavigateAsync(string url)
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string userDataDir = Path.Combine(appData, "PaperWorkbench", "webview2");
            Directory.CreateDirectory(userDataDir);

            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            CoreWebView2 core = _webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = true;

            core.WebMessageReceived += OnWebMessageReceived;
            core.NewWindowRequested += OnNewWindowRequested;
            if (_smokeMode)
            {
                core.NavigationCompleted += OnSmokeNavigationCompleted;
            }

            core.Navigate(url);
        }

        private async void OnSmokeNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            try
            {
                await Task.Delay(700);
                string titleJson = await _webView.CoreWebView2.ExecuteScriptAsync("document.title");
                string railCountJson = await _webView.CoreWebView2.ExecuteScriptAsync("document.querySelectorAll('.pw-rail-btn').length");
                string statusJson = await _webView.CoreWebView2.ExecuteScriptAsync("document.getElementById('stat-summary') ? document.getElementById('stat-summary').textContent : ''");
                WriteSmokeResult(string.Format(
                    "SMOKE_OK url={0} success={1} title={2} railButtons={3} summary={4}",
                    _backendUrl,
                    e.IsSuccess,
                    titleJson,
                    railCountJson,
                    statusJson
                ));
            }
            catch (Exception ex)
            {
                WriteSmokeResult("ERROR: " + ex.Message);
            }
            finally
            {
                Close();
            }
        }

        private void WriteSmokeResult(string line)
        {
            if (!_smokeMode || string.IsNullOrEmpty(_smokeLogPath)) return;
            try
            {
                File.WriteAllText(_smokeLogPath, line + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            string uri = e.Uri ?? "";
            if (uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                }
                catch { }
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw;
            try
            {
                raw = e.TryGetWebMessageAsString();
            }
            catch
            {
                return;
            }
            if (string.IsNullOrEmpty(raw)) return;

            Dictionary<string, object> msg = null;
            try
            {
                msg = _json.Deserialize<Dictionary<string, object>>(raw);
            }
            catch
            {
                return;
            }
            if (msg == null) return;

            object idObj = msg.ContainsKey("id") ? msg["id"] : null;
            string action = msg.ContainsKey("action") && msg["action"] != null ? msg["action"].ToString() : "";

            if (action == "pickTexFile")
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = "选择论文主 LaTeX 文件 (.tex)";
                    dlg.Filter = "LaTeX Files (*.tex)|*.tex|All Files (*.*)|*.*";
                    dlg.CheckFileExists = true;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        SendBridgeReply(idObj, true, dlg.FileName, null);
                    }
                    else
                    {
                        SendBridgeReply(idObj, false, null, "cancelled");
                    }
                }
                return;
            }

            if (action == "setTheme")
            {
                string themeName = msg.ContainsKey("theme") && msg["theme"] != null ? msg["theme"].ToString() : "light";
                ApplyWindowTheme(themeName);
                SendBridgeReply(idObj, true, null, null);
                return;
            }

            if (action == "openExternal")
            {
                string target = msg.ContainsKey("url") && msg["url"] != null ? msg["url"].ToString().Trim() : "";
                if (target.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                    target.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                        SendBridgeReply(idObj, true, null, null);
                    }
                    catch (Exception ex)
                    {
                        SendBridgeReply(idObj, false, null, ex.Message);
                    }
                }
                else
                {
                    SendBridgeReply(idObj, false, null, "disallowed_scheme");
                }
            }
        }

        private void SendBridgeReply(object idObj, bool ok, string path, string error)
        {
            if (_webView == null || _webView.CoreWebView2 == null) return;
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["id"] = idObj;
            payload["ok"] = ok;
            if (path != null) payload["path"] = path;
            if (error != null) payload["error"] = error;
            string serialized = _json.Serialize(payload);
            string script = string.Format("window.dispatchEvent(new CustomEvent('pw-desktop-reply', {{ detail: {0} }}));", serialized);
            _webView.CoreWebView2.ExecuteScriptAsync(script);
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_closingDone) return;
            _closingDone = true;
            try
            {
                if (_backendProc != null && !_backendProc.HasExited)
                {
                    _backendProc.Kill();
                }
            }
            catch { }
            NativeJob.DisposeJob(_jobHandle);
            _jobHandle = IntPtr.Zero;
        }
    }

    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool smoke = false;
            string smokeLog = null;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--smoke-test")
                {
                    smoke = true;
                }
                else if (args[i] == "--smoke-log" && i + 1 < args.Length)
                {
                    smokeLog = args[++i];
                }
            }

            Application.Run(new MainForm(smoke, smokeLog));
        }
    }
}
