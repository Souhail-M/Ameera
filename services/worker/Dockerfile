FROM python:3.12-slim

# libgl/libglib: required by OpenCV inside PaddleOCR / RapidOCR
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app
COPY services/worker/pyproject.toml ./
RUN uv pip install --system -r pyproject.toml

# CPU-only torch (same index serves amd64 + aarch64), then EmbeddingGemma 2 deps.
# torchvision: EmbeddingGemma 2 builds its video processor even for text-only use.
ARG WITH_ML=1
RUN if [ "$WITH_ML" = "1" ]; then \
      uv pip install --system torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
      uv pip install --system -r pyproject.toml --extra ml ; fi

# Plan Q16: PP-OCRv6 from Paddle's own index (no aarch64 wheel on PyPI); fallback rapidocr.
ARG OCR_ENGINE=paddle
RUN if [ "$OCR_ENGINE" = "paddle" ]; then \
      ( pip install --no-cache-dir paddlepaddle -i https://www.paddlepaddle.org.cn/packages/stable/cpu/ \
        && pip install --no-cache-dir "paddleocr>=3.7" ) \
      || ( echo "Paddle indisponible -> rapidocr" && uv pip install --system -r pyproject.toml --extra ocr-fallback ) ; \
    else uv pip install --system -r pyproject.toml --extra ocr-fallback ; fi

COPY services/worker/*.py ./
COPY packages/db/migrations ./migrations
COPY infra/drills ./drills

ENV PYTHONUNBUFFERED=1 HF_HOME=/models/hf PADDLE_PDX_CACHE_HOME=/models/paddle
CMD ["nice", "-n", "10", "python", "main.py"]
