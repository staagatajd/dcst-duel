"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useRef } from "react";
import type { editor } from "monaco-editor";

const MonacoEditor = dynamic(async () => {
  const [{ default: Editor, loader }, monaco] = await Promise.all([
    import("@monaco-editor/react"),
    import("monaco-editor"),
  ]);
  self.MonacoEnvironment = {
    getWorker: () => new Worker(new URL("monaco-editor/editor/editor.worker.js", import.meta.url), { type: "module" }),
  };
  loader.config({ monaco });
  return Editor;
}, { ssr: false, loading: () => <span>Loading editor...</span> });

export type LanguageId = "c" | "cpp" | "java" | "python";

interface CodeEditorProps {
  language: LanguageId;
  value: string;
  onChange: (value: string) => void;
  maxCharacters?: number;
  readOnly?: boolean;
}

export function CodeEditor({
  language,
  value,
  onChange,
  maxCharacters = 20000,
  readOnly = false,
}: CodeEditorProps) {
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const acceptedValue = useRef(value);

  useLayoutEffect(() => {
    acceptedValue.current = value;
  }, [language, value]);

  return (
    <MonacoEditor
      key={language}
      language={language}
      value={value}
      height="100%"
      width="100%"
      theme="vs-dark"
      loading="Loading editor..."
      options={{
        automaticLayout: true,
        readOnly,
        insertSpaces: true,
        tabSize: 4,
        detectIndentation: false,
        autoIndent: "full",
        minimap: { enabled: false },
        lineNumbers: "on",
        fontSize: 16,
        fontFamily: "var(--duel-mono), monospace",
      }}
      onMount={(instance) => { editorRef.current = instance; }}
      onChange={(nextValue, event) => {
        if (nextValue === undefined || nextValue === acceptedValue.current) return;
        if (nextValue.length > maxCharacters && nextValue.length >= acceptedValue.current.length) {
          const instance = editorRef.current;
          // Monaco reports edits after applying them. Restore the last accepted
          // document before notifying the match screen about any change.
          instance?.setValue(acceptedValue.current);
          const range = event.changes[0]?.range;
          if (range) instance?.setPosition({ lineNumber: range.startLineNumber, column: range.startColumn });
          return;
        }
        acceptedValue.current = nextValue;
        onChange(nextValue);
      }}
    />
  );
}
