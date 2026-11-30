// Shared, slimmed-down syntax highlighter.
//
// `import { Prism } from "react-syntax-highlighter"` pulls in every Prism language
// grammar (~300), a large share of the renderer bundle. PrismLight + an explicit list
// keeps only the languages this app's answers actually map to (see toSyntaxLanguage in
// MeetingMode.tsx). Unregistered languages still render, just without colouring.
import { PrismLight } from "react-syntax-highlighter"
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash"
import c from "react-syntax-highlighter/dist/esm/languages/prism/c"
import cpp from "react-syntax-highlighter/dist/esm/languages/prism/cpp"
import csharp from "react-syntax-highlighter/dist/esm/languages/prism/csharp"
import css from "react-syntax-highlighter/dist/esm/languages/prism/css"
import dart from "react-syntax-highlighter/dist/esm/languages/prism/dart"
import go from "react-syntax-highlighter/dist/esm/languages/prism/go"
import java from "react-syntax-highlighter/dist/esm/languages/prism/java"
import javascript from "react-syntax-highlighter/dist/esm/languages/prism/javascript"
import json from "react-syntax-highlighter/dist/esm/languages/prism/json"
import jsx from "react-syntax-highlighter/dist/esm/languages/prism/jsx"
import kotlin from "react-syntax-highlighter/dist/esm/languages/prism/kotlin"
import markdown from "react-syntax-highlighter/dist/esm/languages/prism/markdown"
import markup from "react-syntax-highlighter/dist/esm/languages/prism/markup"
import php from "react-syntax-highlighter/dist/esm/languages/prism/php"
import python from "react-syntax-highlighter/dist/esm/languages/prism/python"
import ruby from "react-syntax-highlighter/dist/esm/languages/prism/ruby"
import rust from "react-syntax-highlighter/dist/esm/languages/prism/rust"
import scala from "react-syntax-highlighter/dist/esm/languages/prism/scala"
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql"
import swift from "react-syntax-highlighter/dist/esm/languages/prism/swift"
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx"
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript"
import yaml from "react-syntax-highlighter/dist/esm/languages/prism/yaml"

const languages: Record<string, unknown> = {
  bash, shell: bash, sh: bash,
  c, cpp, "c++": cpp, csharp, cs: csharp,
  css, dart, go, java,
  javascript, js: javascript, jsx,
  json, kotlin, markdown, md: markdown,
  markup, html: markup, xml: markup, vue: markup, svelte: markup, astro: markup,
  php, python, py: python, ruby, rust, scala, sql, swift,
  tsx, typescript, ts: typescript, yaml, yml: yaml
}

Object.entries(languages).forEach(([name, grammar]) => {
  PrismLight.registerLanguage(name, grammar)
})

export const SyntaxHighlighter = PrismLight
export { default as dracula } from "react-syntax-highlighter/dist/esm/styles/prism/dracula"
