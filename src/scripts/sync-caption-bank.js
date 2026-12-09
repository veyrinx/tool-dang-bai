"use strict";

/** Sinh lib/captionBank.js từ file caption gốc, để bản deploy không có file .md vẫn đọc được kho. */

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const source = path.join(root, "02_Caption_tuyen_creator.md");
const target = path.join(root, "node", "lib", "captionBank.js");
const content = fs.readFileSync(source, "utf8");

fs.writeFileSync(
  target,
  `"use strict";\n\n// Tự sinh từ 02_Caption_tuyen_creator.md. Chạy "npm run sync:bank" sau khi sửa file gốc.\nmodule.exports = ${JSON.stringify(content)};\n`
);
console.log(`Đã cập nhật ${path.relative(root, target)}`);
