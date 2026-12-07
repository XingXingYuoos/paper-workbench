FROM python:3.12-slim

WORKDIR /app
COPY . /app

ENV HOST=0.0.0.0
ENV PORT=18092
ENV WORKBENCH_DATA_DIR=/app/data

EXPOSE 18092
VOLUME ["/app/data"]

CMD ["python3", "-u", "server.py"]
