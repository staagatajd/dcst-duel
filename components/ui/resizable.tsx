"use client";

import * as Resizable from "react-resizable-panels";

function ResizablePanelGroup(props: Resizable.GroupProps) {
  return <Resizable.Group data-slot="resizable-panel-group" {...props} />;
}

function ResizablePanel(props: Resizable.PanelProps) {
  return <Resizable.Panel data-slot="resizable-panel" {...props} />;
}

function ResizableHandle(props: Resizable.SeparatorProps) {
  return <Resizable.Separator data-slot="resizable-handle" {...props} />;
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };
