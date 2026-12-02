// Written by scripts/patterns/scaffold.py from the ## Command set section of ui-brief.md; change the brief and run it again.
import type { CommandSpec } from "@/lib/commands"

export const COMMAND_SET: CommandSpec[] = [
  { id: "save", place: "quick-access", tab: "", group: "", label: "上書き保存", size: "small", action: "save", keys: "Ctrl+S", keytip: "1", enabledWhen: "always" },
  { id: "undo", place: "quick-access", tab: "", group: "", label: "元に戻す", size: "small", action: "undo", keys: "Ctrl+Z", keytip: "2", enabledWhen: "元に戻せる操作がある" },
  { id: "redo", place: "quick-access", tab: "", group: "", label: "やり直し", size: "small", action: "redo", keys: "Ctrl+Y", keytip: "3", enabledWhen: "やり直せる操作がある" },
  { id: "back", place: "file-view", tab: "", group: "", label: "戻る", size: "", action: "back", keys: "none", keytip: "B", enabledWhen: "always" },
  { id: "new", place: "file-view", tab: "", group: "", label: "新規", size: "", action: "new", keys: "Ctrl+N", keytip: "N", enabledWhen: "always" },
  { id: "open", place: "file-view", tab: "", group: "", label: "開く", size: "", action: "open", keys: "Ctrl+O", keytip: "O", enabledWhen: "always" },
  { id: "save", place: "file-view", tab: "", group: "", label: "上書き保存", size: "small", action: "save", keys: "Ctrl+S", keytip: "S", enabledWhen: "always" },
  { id: "save-as", place: "file-view", tab: "", group: "", label: "名前を付けて保存", size: "", action: "save-as", keys: "F12", keytip: "A", enabledWhen: "always" },
  { id: "close", place: "file-view", tab: "", group: "", label: "閉じる", size: "", action: "close", keys: "Ctrl+W", keytip: "C", enabledWhen: "always" },
  { id: "app-03", place: "file-view", tab: "", group: "", label: "オプション", size: "", action: "app", keys: "none", keytip: "T", enabledWhen: "always" },
  { id: "paste", place: "ribbon", tab: "ホーム", group: "クリップボード", label: "貼り付け", size: "large", action: "paste", keys: "Ctrl+V", keytip: "V", enabledWhen: "always" },
  { id: "cut", place: "ribbon", tab: "ホーム", group: "クリップボード", label: "切り取り", size: "small", action: "cut", keys: "Ctrl+X", keytip: "X", enabledWhen: "文書内で範囲を選択している" },
  { id: "copy", place: "ribbon", tab: "ホーム", group: "クリップボード", label: "コピー", size: "small", action: "copy", keys: "Ctrl+C", keytip: "C", enabledWhen: "文書内で範囲を選択している" },
  { id: "app-01", place: "ribbon", tab: "ホーム", group: "生成", label: "生成", size: "large", action: "app", keys: "none", keytip: "G", enabledWhen: "always" },
  { id: "app-02", place: "ribbon", tab: "表示", group: "表示", label: "YAML", size: "check", action: "app", keys: "none", keytip: "Y", enabledWhen: "always" },
]
