"use client";

import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { EditorState, Compartment } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";

export type LanguageId = "c" | "cpp" | "java" | "python";

interface CodeEditorProps {
  language: LanguageId;
  value: string;
  onChange: (value: string) => void;
  maxCharacters?: number;
  readOnly?: boolean;
}

// Return the appropriate language extension for CodeMirror.
function getLanguageExtension(lang: LanguageId) {
  switch (lang) {
    case "c":
    case "cpp":
      // C++ mode provides syntax highlighting for both C and C++.
      return cpp();
    case "java":
      return java();
    case "python":
      return python();
  }
}

// Editor theme aligned with the application colors and phone accessibility.
const appEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "14px",
      fontFamily: "var(--font-mono), monospace",
      backgroundColor: "var(--background)",
      color: "var(--foreground)",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-mono), monospace",
      lineHeight: "1.6",
    },
    ".cm-content": {
      padding: "12px 0",
      caretColor: "var(--primary)",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--primary)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-cursor": {
      borderLeftColor: "var(--primary)",
    },
    ".cm-gutters": {
      backgroundColor: "color-mix(in oklch, var(--muted) 25%, var(--background))",
      color: "var(--muted-foreground)",
      borderRight: "1px solid var(--border)",
      fontFamily: "var(--font-mono), monospace",
      fontSize: "12px",
      minWidth: "38px",
    },
    ".cm-gutterElement": {
      paddingLeft: "8px",
      paddingRight: "8px",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--foreground)",
      fontWeight: "600",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in oklch, var(--muted) 35%, transparent)",
    },
    ".cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "color-mix(in oklch, var(--primary) 30%, transparent) !important",
    },
    "&.cm-focused": {
      outline: "none",
    },
  },
  { dark: true }
);

export function CodeEditor({
  language,
  value,
  onChange,
  maxCharacters = 20000,
  readOnly = false,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);

  // Keep the latest onChange callback in a ref to avoid recreating the listener.
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Mount the CodeMirror editor instance.
  useEffect(() => {
    if (!containerRef.current) return;

    // Transaction filter to strictly block any edits exceeding maxCharacters.
    const charLimitFilter = EditorState.transactionFilter.of((tr) => {
      if (tr.docChanged && tr.newDoc.length > maxCharacters) {
        return [];
      }
      return tr;
    });

    const startState = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        oneDark,
        appEditorTheme,
        charLimitFilter,
        langCompartment.current.of(getLanguageExtension(language)),
        readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state: startState,
      parent: containerRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dynamically reconfigure syntax highlighting when the language changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  // Dynamically update the readOnly state if toggled.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  // Synchronize document contents when switching tabs or external updates occur.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (value !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full min-h-[250px] overflow-hidden flex flex-col font-mono text-sm"
    />
  );
}
