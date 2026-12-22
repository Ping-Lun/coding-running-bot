"""
LangChain + Gemini API 多模態互動式對話程式
============================================
使用 LangChain 框架搭配 Google Gemini 2.0 Flash，
支援多輪對話、圖片/PDF/TXT 檔案輸入，
並在結束時將對話匯出為 JSON。
"""

import os
import re
import json
import time
import base64
from datetime import datetime, timezone, timedelta

from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage

MODEL_NAME = "gemini-2.0-flash"
MAX_RETRIES = 3
TZ = timezone(timedelta(hours=8))

# 支援的檔案類型
IMAGE_EXTS = {".jpg", ".jpeg", ".png"}
PDF_EXTS = {".pdf"}
TEXT_EXTS = {".txt"}
ALL_SUPPORTED_EXTS = IMAGE_EXTS | PDF_EXTS | TEXT_EXTS


# ── 工具函式 ──────────────────────────────────────────────

def call_with_retry(llm, messages):
    """呼叫模型，遇到 429 自動等待重試。"""
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            return llm.invoke(messages)
        except Exception as e:
            error_msg = str(e)
            if "429" in error_msg or "RESOURCE_EXHAUSTED" in error_msg:
                wait_time = 20 * attempt
                print(f"\n⏳ API 配額超限，等待 {wait_time} 秒後重試... ({attempt}/{MAX_RETRIES})")
                time.sleep(wait_time)
            else:
                raise e
    raise Exception("已達最大重試次數，請稍後再試或檢查 API 配額。")


def detect_file_path(text: str) -> tuple[str | None, str]:
    """
    從使用者輸入中偵測檔案路徑。
    回傳 (檔案路徑, 剩餘文字)；若無檔案路徑則回傳 (None, 原始文字)。
    """
    # 嘗試匹配帶引號的路徑，或不含空白的路徑
    patterns = [
        r'"([^"]+)"',       # "path with spaces"
        r"'([^']+)'",       # 'path with spaces'
        r'(\S+)',            # path_without_spaces
    ]

    for pattern in patterns:
        for match in re.finditer(pattern, text):
            candidate = match.group(1)
            ext = os.path.splitext(candidate)[1].lower()
            if ext in ALL_SUPPORTED_EXTS and os.path.isfile(candidate):
                remaining = text[:match.start()] + text[match.end():]
                return candidate, remaining.strip()

    return None, text


def get_file_type(filepath: str) -> str:
    """根據副檔名判斷檔案類別。"""
    ext = os.path.splitext(filepath)[1].lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext in PDF_EXTS:
        return "pdf"
    if ext in TEXT_EXTS:
        return "text"
    return "unknown"


def load_image_as_base64(filepath: str) -> dict:
    """讀取圖片並轉為 base64 data URI。"""
    ext = os.path.splitext(filepath)[1].lower()
    mime_map = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
    mime = mime_map.get(ext, "image/jpeg")

    with open(filepath, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("utf-8")

    return {
        "type": "image_url",
        "image_url": {"url": f"data:{mime};base64,{b64}"},
    }


def load_pdf_text(filepath: str) -> str:
    """使用 PyPDFLoader 讀取 PDF 全文。"""
    from langchain_community.document_loaders import PyPDFLoader

    loader = PyPDFLoader(filepath)
    pages = loader.load()
    full_text = "\n\n".join(
        f"[第 {i+1} 頁]\n{page.page_content}" for i, page in enumerate(pages)
    )
    return full_text


def load_txt(filepath: str) -> str:
    """讀取純文字檔內容。"""
    with open(filepath, "r", encoding="utf-8") as f:
        return f.read()


# ── 訊息建構 ──────────────────────────────────────────────

def build_message(user_text: str, filepath: str | None):
    """
    根據使用者輸入與檔案路徑，建構 HumanMessage。
    回傳 (HumanMessage, log_entry_dict)。
    """
    now_iso = datetime.now(TZ).isoformat()

    # ── 純文字（無檔案）──
    if filepath is None:
        msg = HumanMessage(content=user_text)
        log = {"timestamp": now_iso, "role": "user", "content": user_text}
        return msg, log

    file_type = get_file_type(filepath)
    prompt = user_text if user_text else "請描述或分析這個檔案的內容。"

    # ── 圖片 ──
    if file_type == "image":
        image_part = load_image_as_base64(filepath)
        content = [
            {"type": "text", "text": prompt},
            image_part,
        ]
        msg = HumanMessage(content=content)
        log = {
            "timestamp": now_iso,
            "role": "user",
            "content": prompt,
            "file": {"path": filepath, "type": "image"},
        }
        return msg, log

    # ── PDF ──
    if file_type == "pdf":
        pdf_text = load_pdf_text(filepath)
        combined = f"以下是 PDF 檔案「{os.path.basename(filepath)}」的內容：\n\n{pdf_text}\n\n{prompt}"
        msg = HumanMessage(content=combined)
        log = {
            "timestamp": now_iso,
            "role": "user",
            "content": prompt,
            "file": {"path": filepath, "type": "pdf", "extracted_text": pdf_text},
        }
        return msg, log

    # ── TXT ──
    if file_type == "text":
        txt_content = load_txt(filepath)
        combined = f"以下是文字檔「{os.path.basename(filepath)}」的內容：\n\n{txt_content}\n\n{prompt}"
        msg = HumanMessage(content=combined)
        log = {
            "timestamp": now_iso,
            "role": "user",
            "content": prompt,
            "file": {"path": filepath, "type": "text", "extracted_text": txt_content},
        }
        return msg, log

    # fallback
    msg = HumanMessage(content=user_text)
    log = {"timestamp": now_iso, "role": "user", "content": user_text}
    return msg, log


# ── 儲存對話 ─────────────────────────────────────────────

def save_conversation(conversation_log: list[dict]):
    """將對話紀錄儲存為 JSON 檔案（chat_YYYYMMDD_HHMMSS.json）。"""
    if not conversation_log:
        print("📝 沒有對話紀錄，跳過儲存。")
        return

    now = datetime.now(TZ)
    filename = now.strftime("chat_%Y%m%d_%H%M%S.json")

    with open(filename, "w", encoding="utf-8") as f:
        json.dump(conversation_log, f, ensure_ascii=False, indent=2)

    print(f"💾 對話紀錄已儲存至 {filename}")


# ── 主程式 ────────────────────────────────────────────────

def main():
    load_dotenv()
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        print("❌ 找不到 GEMINI_API_KEY，請確認 .env 檔案已正確設定。")
        return

    llm = ChatGoogleGenerativeAI(
        model=MODEL_NAME,
        google_api_key=api_key,
        temperature=0.7,
    )

    chat_history: list = [
        SystemMessage(content="你是一個友善的 AI 助手，請用繁體中文回答。你能分析圖片、PDF 與文字檔的內容。"),
    ]
    conversation_log: list[dict] = []

    supported = ", ".join(sorted(ALL_SUPPORTED_EXTS))
    print("=" * 55)
    print(f"🤖 Gemini 多模態對話助手 (模型: {MODEL_NAME})")
    print(f"   支援檔案類型: {supported}")
    print("   輸入訊息開始對話，輸入 'exit' 離開")
    print("   附加檔案: 直接輸入檔案路徑，可加上問題")
    print("   範例: C:\\photo.jpg 這張圖片是什麼？")
    print("=" * 55)

    while True:
        try:
            user_input = input("\n👤 你: ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\n👋 再見！")
            break

        if not user_input:
            continue

        if user_input.lower() == "exit":
            print("👋 再見！")
            break

        # 偵測檔案路徑
        filepath, remaining_text = detect_file_path(user_input)

        if filepath:
            ftype = get_file_type(filepath)
            print(f"📎 偵測到{ftype}檔案: {filepath}")

        try:
            # 建構訊息
            msg, user_log = build_message(remaining_text, filepath)
            chat_history.append(msg)
            conversation_log.append(user_log)

            # 呼叫模型
            response = call_with_retry(llm, chat_history)

            # 記錄 AI 回覆
            chat_history.append(AIMessage(content=response.content))
            conversation_log.append({
                "timestamp": datetime.now(TZ).isoformat(),
                "role": "ai",
                "content": response.content,
            })

            print(f"\n🤖 Gemini: {response.content}")

        except Exception as e:
            chat_history.pop()
            conversation_log.pop()
            print(f"\n❌ 發生錯誤: {e}")

    # 程式結束時儲存
    save_conversation(conversation_log)


if __name__ == "__main__":
    main()
