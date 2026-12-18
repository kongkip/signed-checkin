FROM python:3.12-slim
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["sh","-c","python manage.py migrate && python manage.py ensure_demo_staff && gunicorn config.wsgi:application --bind 0.0.0.0:8000 --timeout 240 --workers 2"]
