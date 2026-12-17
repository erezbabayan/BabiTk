/**
 * Text BabiTk itself sent on WhatsApp. Catch-up and the live webhook must
 * never turn these into notebook items. Matched by prefix/marker, because
 * Green-API history often omits `sendByApi` on API-sent group messages.
 */

export function isBotSentWhatsAppText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    t.startsWith("BabiTk") ||
    t.startsWith("*BabiTk") ||
    t.startsWith("מידע חדש נכנס למערכת") ||
    t.includes("נכנסו למערכת BabaiTk") ||
    t.includes("מ-BabiTk") ||
    t.startsWith("נקלט") ||
    t.startsWith("נפתחו ") ||
    t.startsWith("קלטתי") ||
    t.startsWith("לא הצלחתי") ||
    t.startsWith("לא שמרתי") ||
    t.startsWith("חרגת ממכסת") ||
    t.startsWith("הגעת למכסת") ||
    t.startsWith("מספר הטלפון שלך לא מקושר") ||
    t.startsWith("הודעה יומית") ||
    t.startsWith("מספר שולח נוסף") ||
    t.startsWith("✓ בדיקת") ||
    t.startsWith("📋") ||
    t.startsWith("⏰ תזכורת") ||
    t.startsWith("🗓") ||
    t.startsWith("📒") ||
    t.includes("במחברת שמחכה") ||
    t.includes("במחברת שמחכים") ||
    t.startsWith("ריכוז תזכורות") ||
    t.startsWith("סיכום השבוע") ||
    t.startsWith("בוקר טוב") ||
    t.startsWith("אין משימות") ||
    t.startsWith("סומן כבוצע") ||
    t.startsWith("נדחה ל-") ||
    t.startsWith("עודכן ל-") ||
    t.startsWith("אפשר לשאול אותי") ||
    t.startsWith("אפשר לפרק את זה") ||
    t.startsWith("בקבוצה הזו אפשר") ||
    t.startsWith("לא מצאתי פריט") ||
    t.startsWith("לא מצאתי כרטיס") ||
    t.startsWith("מצאתי על «") ||
    t.startsWith("הפריט כבר לא") ||
    t.startsWith("המשימה הזו עדיין פתוחה") ||
    t.startsWith("המשימות האלה עדיין פתוחות") ||
    t.startsWith("בוטלה הקליטה") ||
    t.startsWith("הסימון «בוצע» בוטל") ||
    t.startsWith("הדחייה בוטלה") ||
    t.startsWith("ביטול כבוי") ||
    t.startsWith("ביטול עדיין לא זמין") ||
    t.startsWith("אין פעולה אחרונה לביטול") ||
    t.startsWith("קוד האימות שלך ב-BabiTk") ||
    t.includes("השב:") ||
    t.includes("לא נרשם פריט")
  ) {
    return true;
  }
  return false;
}
