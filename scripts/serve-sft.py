"""
OpenAI-compatible API server with resident LoRA adapters and <1ms hot-swap.
Uses transformers + bitsandbytes 4-bit for WSL2 compatibility.

Supports model names:
  - qwen3-8b-sft: base SFT model (adapters disabled)
  - narrative: narrative-type LoRA (叙事单元分类)
  - attribution: attribution-best LoRA (角色归因)
  - scene: scene-boundary LoRA (场景边界)

Usage:
    pip install transformers flask bitsandbytes accelerate torch peft
    python3 serve-sft.py
"""

import os
import time
import uuid
import threading
import torch
from flask import Flask, request, jsonify

MODEL_DIR = os.environ.get("MODEL_DIR", "/mnt/d/Project/novel2glagame/model")
BASE_MODEL_PATH = os.path.join(MODEL_DIR, "qwen3-8b-novel-base-sft")
PORT = int(os.environ.get("PORT", "8000"))

LORA_ADAPTERS = {
    "narrative": os.path.join(MODEL_DIR, "narrative-type-lora"),
    "attribution": os.path.join(MODEL_DIR, "attribution-best-lora"),
    "scene": os.path.join(MODEL_DIR, "scene-boundary-lora"),
}

print(f"Base model: {BASE_MODEL_PATH}")
print(f"LoRA adapters configured: {list(LORA_ADAPTERS.keys())}")

from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
from peft import PeftModel

print(f"GPU: {torch.cuda.get_device_name(0)}")
print(f"Free memory: {torch.cuda.mem_get_info(0)[0] / 1024**3:.1f} GB")

bnb_config = BitsAndBytesConfig(
    load_in_4bit=True,
    bnb_4bit_compute_dtype=torch.float16,
    bnb_4bit_quant_type="nf4",
)

tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL_PATH, trust_remote_code=True)
base_model = AutoModelForCausalLM.from_pretrained(
    BASE_MODEL_PATH,
    quantization_config=bnb_config,
    device_map={"": 0},
    trust_remote_code=True,
    torch_dtype=torch.float16,
)
print(f"Base model loaded. GPU memory: {torch.cuda.memory_allocated(0) / 1024**3:.1f} GB")

# Preload all existing LoRA adapters once at startup so switching takes <1ms.
peft_model = None
loaded_adapters = []
for adapter_name, adapter_path in LORA_ADAPTERS.items():
    if not os.path.isdir(adapter_path):
        print(f"  [WARN] Adapter directory missing, skipping '{adapter_name}': {adapter_path}")
        continue
    if peft_model is None:
        peft_model = PeftModel.from_pretrained(base_model, adapter_path, adapter_name=adapter_name)
    else:
        peft_model.load_adapter(adapter_path, adapter_name=adapter_name)
    loaded_adapters.append(adapter_name)
    print(f"  Preloaded adapter '{adapter_name}' -> GPU: {torch.cuda.memory_allocated(0) / 1024**3:.1f} GB")

active_model = peft_model if peft_model is not None else base_model
current_adapter = loaded_adapters[0] if loaded_adapters else "base"
if peft_model is not None and loaded_adapters:
    peft_model.set_adapter(current_adapter)

model_lock = threading.Lock()


def resolve_adapter_name(model_name: str) -> str:
    lower = (model_name or "").strip().lower()
    if lower in loaded_adapters:
        return lower
    for name in ("narrative", "attribution", "scene"):
        if name in lower and name in loaded_adapters:
            return name
    return "base"


def select_adapter_locked(adapter_name: str):
    """Switch resident adapter (<1ms). Must be called inside model_lock."""
    global current_adapter
    if peft_model is None:
        current_adapter = "base"
        return base_model

    if adapter_name == "base" or adapter_name not in loaded_adapters:
        peft_model.disable_adapter_layers()
        current_adapter = "base"
    else:
        peft_model.enable_adapter_layers()
        if current_adapter != adapter_name:
            peft_model.set_adapter(adapter_name)
        current_adapter = adapter_name
    return peft_model


app = Flask(__name__)


@app.route("/v1/chat/completions", methods=["POST"])
def chat_completions():
    data = request.json or {}
    messages = data.get("messages", [])
    model_name = data.get("model", "qwen3-8b-sft")
    max_tokens = int(data.get("max_tokens", 512))
    temperature = float(data.get("temperature", 0.3))
    target_adapter = resolve_adapter_name(model_name)

    text = tokenizer.apply_chat_template(
        messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
    )
    text = text.replace("<think>\n</think>\n\n", "").replace("<think></think>", "")

    try:
        # Hold lock across adapter selection and generation so concurrent calls never mix LoRAs
        with model_lock:
            infer_model = select_adapter_locked(target_adapter)
            inputs = tokenizer(text, return_tensors="pt").to(infer_model.device)
            with torch.no_grad():
                outputs = infer_model.generate(
                    **inputs,
                    max_new_tokens=max_tokens,
                    temperature=temperature if temperature > 0 else None,
                    do_sample=temperature > 0,
                    top_p=data.get("top_p", 0.95),
                )
    except Exception as e:
        return jsonify({"error": f"Generation failed: {str(e)}"}), 500

    prompt_len = inputs["input_ids"].shape[-1]
    generated = outputs[0][prompt_len:]
    content = tokenizer.decode(generated, skip_special_tokens=True).strip()

    return jsonify({
        "id": f"chatcmpl-{uuid.uuid4().hex[:8]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model_name,
        "choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": content},
            "finish_reason": "stop",
        }],
        "usage": {
            "prompt_tokens": int(prompt_len),
            "completion_tokens": int(len(generated)),
            "total_tokens": int(prompt_len + len(generated)),
        },
    })


@app.route("/v1/models", methods=["GET"])
def list_models():
    models = [{"id": "qwen3-8b-sft", "object": "model"}]
    for name in loaded_adapters:
        models.append({"id": name, "object": "model"})
    return jsonify({"data": models})


@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "gpu_memory_gb": round(torch.cuda.memory_allocated(0) / 1024**3, 1),
        "active_adapter": current_adapter,
        "loaded_adapters": loaded_adapters,
        "available_adapters": loaded_adapters,
    })


if __name__ == "__main__":
    print(f"\nStarting server on port {PORT}...")
    print(f"Models: qwen3-8b-sft, {', '.join(loaded_adapters)}")
    print("Note: All LoRA adapters preloaded in memory; <1ms hot-swap enabled.")
    app.run(host="0.0.0.0", port=PORT, threaded=True)
