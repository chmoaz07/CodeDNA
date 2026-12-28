import Editor from '../../components/LocalCodeEditor'
import 'monaco-editor/languages/definitions/typescript/register.js'
import 'monaco-editor/languages/definitions/html/register.js'

export default function EvidenceEditor({ document, start, end }) {
  return <Editor
    height="100%"
    value={document.text}
    language={document.language}
    theme="vs-dark"
    options={{
      readOnly: true,
      domReadOnly: true,
      ariaLabel: 'Read-only source code',
      lineNumbers: line => String(document.startLine + line - 1),
      lineNumbersMinChars: 4,
      fontSize: 14,
      lineHeight: 21,
      padding: { top: 12, bottom: 12 },
      glyphMargin: true,
      renderLineHighlight: 'none',
      minimap: { enabled: false },
      automaticLayout: true,
      links: false,
      hover: { enabled: false },
      folding: false,
      scrollBeyondLastLine: false
    }}
    onMount={(editor, monaco) => {
      const first = start - document.startLine + 1
      const last = Math.min(end, document.endLine) - document.startLine + 1
      editor.createDecorationsCollection([{
        range: new monaco.Range(first, 1, last, 1),
        options: { isWholeLine: true, className: 'source-evidence-highlight', linesDecorationsClassName: 'source-evidence-gutter' }
      }])
      editor.revealLineNearTop(first, monaco.editor.ScrollType.Immediate)
      editor.onDidLayoutChange(() => {
        editor.revealLineInCenterIfOutsideViewport(first, monaco.editor.ScrollType.Immediate)
      })
    }}
  />
}
