# סנכרון לקורא הספרים

אחסון פרטי בחשבון ה-Cloudflare שלך. האפליקציה מצפינה הכול לפני השליחה, ומפתח ההצפנה נמצא רק במכשירים שלך ובקוד החיבור. השרת רואה כמה פריטים יש, מה גודלם ומתי השתנו, ולא את תוכנם.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/d4ss5j9yys-web/book-reader/tree/main/cloud)

1. לחץ על הכפתור, היכנס ל-Cloudflare ואשר את ההתקנה.
2. פתח את הכתובת שקיבלת (`https://book-reader-sync.….workers.dev`) והעתק אותה.
3. באפליקציה: המדף, "סנכרון", הדבק ולחץ "חבר".

המכשיר הראשון שמתחבר נועל את האחסון. מכשיר נוסף מתחבר רק עם הקוד שהראשון מציג.

למחיקת הכול מהענן: מחק את ה-Worker בלוח הבקרה של Cloudflare.
