"""
Chainlit Web GUI for Gemini 多模態對話助手
==========================================
基於 Chainlit 框架，複用 chat.py 中的核心邏輯，
提供 Web 介面進行多輪對話、檔案上傳（圖片/PDF/TXT）。
"""

import os
import asyncio
from datetime import datetime

import chainlit as cl
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import SystemMessage, AIMessage
from dotenv import load_dotenv

from chat import (
    MODEL_NAME,
    TZ,
    IMAGE_EXTS,
    PDF_EXTS,
    TEXT_EXTS,
    ALL_SUPPORTED_EXTS,
    call_with_retry,
    build_message,
    save_conversation,
    get_file_type,
)

load_dotenv()


@cl.on_chat_start
async def on_chat_start():
    """初始化對話 Session：建立 LLM 與對話歷史。"""
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        await cl.Message(content="❌ 找不到 GEMINI_API_KEY，請確認 `.env` 檔案已正確設定。").send()
        return

    llm = ChatGoogleGenerativeAI(
        model=MODEL_NAME,
        google_api_key=api_key,
        temperature=0.7,
    )

    chat_history = [
        SystemMessage(content="你是一個友善的 AI 助手，請用繁體中文回答。你能分析圖片、PDF 與文字檔的內容。"),
    ]
    conversation_log = []

    # 存入 user_session
    cl.user_session.set("llm", llm)
    cl.user_session.set("chat_history", chat_history)
    cl.user_session.set("conversation_log", conversation_log)

    supported = ", ".join(sorted(ALL_SUPPORTED_EXTS))
    await cl.Message(
        content=(
            f"🤖 **Gemini 多模態對話助手** 已就緒！\n\n"
            f"📎 支援檔案類型：`{supported}`\n\n"
            f"您可以直接輸入文字對話，或點擊 📎 按鈕上傳檔案進行分析。"
        )
    ).send()


@cl.on_message
async def on_message(message: cl.Message):
    """處理使用者訊息與附件檔案。"""
    llm = cl.user_session.get("llm")
    chat_history = cl.user_session.get("chat_history")
    conversation_log = cl.user_session.get("conversation_log")

    if not llm:
        await cl.Message(content="❌ LLM 未初始化，請重新整理頁面。").send()
        return

    user_text = message.content or ""
    filepath = None

    # 處理附件檔案
    if message.elements:
        for element in message.elements:
            # Chainlit 元素的 path 屬性包含暫存檔案路徑
            if hasattr(element, "path") and element.path:
                ext = os.path.splitext(element.path)[1].lower()

                # 若副檔名不在支援清單中，嘗試根據 element.name 判斷
                if ext not in ALL_SUPPORTED_EXTS and hasattr(element, "name"):
                    ext = os.path.splitext(element.name)[1].lower()

                    if ext in ALL_SUPPORTED_EXTS:
                        # 將檔案重新命名為正確副檔名
                        new_path = element.path + ext
                        os.rename(element.path, new_path)
                        element.path = new_path

                if ext in ALL_SUPPORTED_EXTS:
                    filepath = element.path
                    ftype = get_file_type(filepath) if ext in ALL_SUPPORTED_EXTS else "unknown"
                    break  # 目前只處理第一個支援的檔案

    # 若有檔案但沒有文字，使用預設提示
    if filepath and not user_text:
        user_text = ""

    try:
        # 建構 LangChain 訊息（複用 chat.py 的邏輯）
        msg, user_log = build_message(user_text, filepath)
        chat_history.append(msg)
        conversation_log.append(user_log)

        # 顯示檔案偵測訊息
        if filepath:
            ftype = get_file_type(filepath)
            type_names = {"image": "圖片", "pdf": "PDF", "text": "文字檔"}
            type_label = type_names.get(ftype, ftype)
            filename = os.path.basename(filepath)
            if hasattr(message, "elements") and message.elements:
                for el in message.elements:
                    if hasattr(el, "name") and el.name:
                        filename = el.name
                        break

        # 呼叫模型（在背景執行緒中執行同步函式，避免阻塞事件迴圈）
        response = await asyncio.to_thread(call_with_retry, llm, chat_history)

        # 記錄 AI 回覆
        chat_history.append(AIMessage(content=response.content))
        conversation_log.append({
            "timestamp": datetime.now(TZ).isoformat(),
            "role": "ai",
            "content": response.content,
        })

        # 即時儲存對話紀錄
        save_conversation(conversation_log)

        # 回傳 AI 回應
        await cl.Message(content=response.content).send()

    except Exception as e:
        # 回滾失敗的訊息
        if chat_history and len(chat_history) > 1:
            chat_history.pop()
        if conversation_log:
            conversation_log.pop()
        await cl.Message(content=f"❌ 發生錯誤：{e}").send()


@cl.on_chat_end
async def on_chat_end():
    """對話結束時儲存對話紀錄。"""
    conversation_log = cl.user_session.get("conversation_log")
    if conversation_log:
        save_conversation(conversation_log)
