import { rubricColumns } from "@/lib/files/rubric-lines";

function childrenOf(node: unknown): unknown[] {
  return node && typeof node === "object" && "children" in node && Array.isArray(node.children)
    ? node.children
    : [];
}

// Preserve columns only for explicitly labelled rubrics with regular rows.
// Keep ordinary tables and nested cells in their original reading order.
function tableText(rows: unknown[]) {
  let width = 0;
  return rows.map((row) => {
    const cells = childrenOf(row);
    const contents = cells.map(plainText);
    const simple = cells.length > 1 && cells.every((cell) =>
      cell !== null && typeof cell === "object" && "type" in cell && cell.type === "tableCell" &&
      (!("colSpan" in cell) || cell.colSpan === 1) && (!("rowSpan" in cell) || cell.rowSpan === 1) &&
      childrenOf(cell).every((child) =>
        child !== null && typeof child === "object" && "type" in child && child.type === "paragraph"));
    if (simple) {
      // Only table cells delimit columns. A descriptor can span paragraphs,
      // contain tabs or end with a percentage unrelated to the row's weight.
      const line = contents.map((text) => text.trim().replace(/[\r\n\t]+/gu, " ")).join("\t");
      if (rubricColumns(line)) width = cells.length;
      if (width === cells.length) return line + "\n\n";
    }
    return contents.join("");
  }).join("");
}

function plainText(node: unknown): string {
  if (!node || typeof node !== "object" || !("type" in node)) return "";
  if (node.type === "text" && "value" in node && typeof node.value === "string") return node.value;
  if (node.type === "tab") return "\t";
  if (node.type === "break") return "\n";
  const children = childrenOf(node);
  if (node.type === "table") return tableText(children);
  return children.map(plainText).join("") + (node.type === "paragraph" ? "\n\n" : "");
}

export async function extractDocxText(
  arrayBuffer: ArrayBuffer,
  convert: typeof import("mammoth").convertToHtml,
) {
  // extractRawText drops manual breaks and cell boundaries. Take plain text
  // from Mammoth's document tree and pass no content to its HTML renderer.
  let text: string | undefined;
  await convert({ arrayBuffer }, {
    externalFileAccess: false,
    includeEmbeddedStyleMap: false,
    includeDefaultStyleMap: false,
    transformDocument(document: unknown) {
      text = plainText(document);
      return { type: "document", children: [], comments: [] };
    },
  });
  if (text === undefined) throw new Error("Missing DOCX document.");
  return text;
}
