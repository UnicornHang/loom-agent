from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_router
from app.config import settings
from app.migrate import upgrade_database


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.app_env != "development":
        raise RuntimeError("当前部署配置仅供开发环境使用，生产部署安全配置尚未完成")
    upgrade_database()
    yield


app = FastAPI(title="Loom Agent API", version="0.1.0", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    if request.url.path.startswith(('/api/v1/model-connections', '/api/v1/wechat-account')):
        # Never echo a rejected key or a request body in a validation response.
        return JSONResponse(status_code=422, content={'detail': [
            {'msg': e['msg'], 'loc': e['loc']} for e in exc.errors()
        ]})
    return await request_validation_exception_handler(request, exc)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(api_router, prefix="/api/v1")
