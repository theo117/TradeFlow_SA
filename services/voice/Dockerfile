FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt faster-whisper==1.2.1
RUN python -c "from faster_whisper.utils import download_model; download_model('small.en',output_dir='/small')" && chmod -R a+rX /small
COPY app.py engine.py ./
USER 10001
ENV HOME=/tmp
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8080","--no-access-log"]
