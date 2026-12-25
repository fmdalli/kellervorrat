# Vorlese-Stimme: Herkunft und Lizenzen

- `sherpa-onnx-tts.js`, `sherpa-onnx-wasm.js`, `daten/sherpa-onnx.wasm`: aus dem npm-Paket
  `sherpa-onnx` 1.13.8 (https://github.com/k2-fsa/sherpa-onnx), Apache-2.0. Die WASM-Datei enthält
  ONNX Runtime (MIT) und eSpeak NG (https://github.com/espeak-ng/espeak-ng), GPL-3.0-or-later.
  Geändert ist nur `sherpa-onnx-wasm.js`: Der Zugriff auf die Festplatte (NODERAWFS) ist im Browser
  abgeschaltet, die Dateien liegen dann im Arbeitsspeicher.
- `daten/phontab`, `phonindex`, `phondata`, `intonations`, `de_dict`, `en_dict`, `lang-de`, `lang-en`:
  Sprachdaten von eSpeak NG, GPL-3.0-or-later.
- `daten/stimme.onnx`, `daten/tokens.txt`: Piper-Stimme `de_DE-thorsten-medium` (int8) aus den
  sherpa-onnx-Veröffentlichungen (`tts-models`). Trainiert mit dem Datensatz Thorsten-Voice
  (https://github.com/thorstenMueller/Thorsten-Voice), CC0.
