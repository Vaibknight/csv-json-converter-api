import fs from "fs";

/**
 * Async generator that yields rows as string[] from a CSV file.
 * Handles:
 *  - commas inside quoted fields
 *  - double-quote escaping ("")
 *  - CRLF/LF newlines
 *  - very large files (streaming, no full-file read)
 */
export async function* parseCsvFile(filePath, encoding = "utf8") {
  const stream = fs.createReadStream(filePath, { encoding });
  let inQuote = false;
  let field = "";
  let row = "";

  for await (const chunk of stream) {
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];

      if (inQuote) {
        if (ch === '"') {
          const next = chunk[i + 1];
          if (next === '"') {
            field += '"';
            i++;
          } else {
            inQuote = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuote = true;
        } else if (ch === ",") {
          row += field.trimEnd() + "\x1f"; // unit separator between fields
          field = "";
        } else if (ch === "\n") {
          row += field.trimEnd();
          yield splitRow(row);
          row = "";
          field = "";
        } else if (ch === "\r") {
          // ignore
        } else {
          field += ch;
        }
      }
    }
  }

  // flush last line
  if (inQuote) throw new Error("CSV parse error: unclosed quote at EOF");
  if (field.length || row.length) {
    row += field.trimEnd();
    yield splitRow(row);
  }
}

function splitRow(row) {
  // split by our separator, then trim spaces around unquoted fields
  return row.split("\x1f").map((s) => s.trim());
}
