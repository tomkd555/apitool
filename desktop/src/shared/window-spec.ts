// Written by scripts/patterns/scaffold.py from the ## Window section of ui-brief.md; change the brief and run it again.
import type { WindowSpec } from "./window-types"

export const WINDOW_SPEC: WindowSpec = {
  "size": {
    "width": 1280,
    "height": 720
  },
  "minimum": {
    "width": 500,
    "height": 480
  },
  "title": "{file} - apitool",
  "leftPane": null,
  "rightPane": {
    "title": "YAML",
    "width": 350,
    "min": 280,
    "max": 480,
    "open": true
  },
  "documentMinWidth": 360,
  "statusBar": {
    "left": [
      "項目数",
      "エラー"
    ],
    "right": []
  },
  "heights": {
    "titleRow": 48,
    "tabRow": 36,
    "commandArea": 112,
    "statusBar": 28
  },
  "colors": {
    "background": "#eff2f7",
    "symbol": "#212223"
  },
  "darkColors": {
    "background": "#1c1f25",
    "symbol": "#edeef1"
  },
  "tabs": [
    {
      "name": "ホーム",
      "keytip": "H"
    },
    {
      "name": "表示",
      "keytip": "W"
    }
  ],
  "collapse": [
    "クリップボード",
    "生成"
  ],
  "closePrompt": {
    "sentence": "このファイルの変更内容を保存しますか?",
    "buttons": [
      "保存",
      "保存しない",
      "キャンセル"
    ]
  }
}
