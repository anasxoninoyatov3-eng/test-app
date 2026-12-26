// Word (.docx) fayldan sof matnni chiqarib oladi (brauzerda ishlaydi).
import mammoth from "mammoth";

export async function extractTextFromDocx(file) {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return (result?.value || "").trim();
}
