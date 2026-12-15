"""Offline OPUS-MT inference. Stdin contains only the selected text segments."""
import json
import pathlib
import sys

import ctranslate2
import sentencepiece


def translate(directory, segments):
    processor = sentencepiece.SentencePieceProcessor(model_file=str(directory / "sentencepiece.model"))
    engine = ctranslate2.Translator(str(directory / "model"), device="cpu", inter_threads=1, intra_threads=4)
    results = []
    for text in segments:
        tokens = processor.encode(text, out_type=str)
        if not tokens:
            raise ValueError("无法编码所选文字")
        parts = []
        while tokens:
            # Stay below the encoder window, breaking at a tokenized word boundary when possible.
            end = min(len(tokens), 180)
            if end < len(tokens):
                end = next((i for i in range(end, 89, -1) if tokens[i].startswith("▁")), end)
            result = engine.translate_batch([tokens[:end]], beam_size=4, max_input_length=0,
                                            max_decoding_length=420, replace_unknowns=True)
            target = result[0].hypotheses[0]
            if len(target) >= 419:
                raise ValueError("模型达到输出长度限制，请选择较短的文本重试")
            out = "".join(target).replace("▁", " ").strip()
            if not out:
                raise ValueError("本地模型未生成译文")
            parts.append(out)
            tokens = tokens[end:]
        results.append("".join(parts))
    return results


if __name__ == "__main__":
    try:
        data = json.load(sys.stdin)
        print(json.dumps(translate(pathlib.Path(sys.argv[1]), data), ensure_ascii=False))
    except ValueError as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
    except Exception:
        print("推理失败，请校验或重新安装本地模型", file=sys.stderr)
        sys.exit(1)
