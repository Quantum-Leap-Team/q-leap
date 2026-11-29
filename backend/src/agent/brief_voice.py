"""Offline synthesis with an operator-provisioned Silero model."""

from io import BytesIO
from threading import Lock
from typing import Literal
import wave

BriefVoice = Literal["xenia", "eugene"]

_lock = Lock()
_model = None
_model_path = None
_SAMPLE_RATE = 24000


def synthesize_brief(text: str, model_path: str, voice: BriefVoice) -> bytes:
    import torch

    global _model, _model_path
    with _lock, torch.inference_mode():
        if _model is None or _model_path != model_path:
            _model = torch.package.PackageImporter(model_path).load_pickle("tts_models", "model")
            _model_path = model_path
        audio = _model.apply_tts(
            text=text, speaker=voice, sample_rate=_SAMPLE_RATE, put_accent=True, put_yo=True,
        )
        pcm = (audio[:120 * _SAMPLE_RATE].detach().cpu().clamp(-1, 1) * 32767).to(torch.int16)

    output = BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(_SAMPLE_RATE)
        wav.writeframes(pcm.numpy().astype("<i2", copy=False).tobytes())
    return output.getvalue()
