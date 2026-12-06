import { readFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { stdout } from "node:process";
import { TextDecoder } from "node:util";
import { chromium } from "playwright";

const htmlPath = new URL("./ProjectOS_Capability_Verification_2026-12-04.html", import.meta.url);
const pdfPath = new URL("./ProjectOS_Capability_Verification_2026-12-04.pdf", import.meta.url);
const html = await readFile(htmlPath, "utf8");
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1448 }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: "load" });
  const pdf = await page.pdf({
    path: fileURLToPath(pdfPath),
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    margin: { top: "17mm", right: "16mm", bottom: "18mm", left: "16mm" },
    headerTemplate: "<span></span>",
    footerTemplate: "<div style='width:100%;font:8px Arial;color:#7b8296;padding:0 16mm;display:flex;justify-content:space-between'><span>ProjectOS capability verification · 4 Dec 2026</span><span><span class='pageNumber'></span> / <span class='totalPages'></span></span></div>",
  });
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") throw new Error("PDF header invalid");
  const pageCount = (pdf.toString("latin1").match(/\/Type\s*\/Page\b/gu) ?? []).length;
  stdout.write(JSON.stringify({ pdfBytes: pdf.length, detectedPages: pageCount }) + "\n");
} finally {
  await browser.close();
}
