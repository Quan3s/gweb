FROM mcr.microsoft.com/playwright/python:v1.65.3-jammy

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    GWEB_HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Xvfb so headed mode does not crash in a display-less container.
RUN apt-get update \
    && apt-get install -y --no-install-recommends xvfb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY checker.py server.py docker-entrypoint.sh ./
COPY static ./static
RUN chmod +x docker-entrypoint.sh

EXPOSE 8077

CMD ["./docker-entrypoint.sh"]
