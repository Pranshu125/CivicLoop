"""Vercel FastAPI serverless entrypoint exposing CivicLoop app instance."""

from backend.main import app

__all__ = ["app"]
