# مصنع المتاجر — النسخة النهائية القابلة للبناء عليها

هذه نسخة SaaS حقيقية من ناحية البنية: PostgreSQL + جلسات دخول + صلاحيات factory/owner + متاجر متعددة + منتجات + طلبات + رفع Themes ZIP.

## تشغيل محلي
1. ثبّت Node.js 18+ و Docker.
2. انسخ `.env.example` إلى `.env` وعدّل SESSION_SECRET.
3. شغّل قاعدة البيانات:
   docker compose up -d
4. ثبّت الحزم:
   npm install
5. طبّق `schema.sql` على PostgreSQL:
   psql "$DATABASE_URL" -f schema.sql
6. أنشئ أول حساب مصنع:
   - شغّل: `node seed-admin.js`
7. شغّل:
   npm start
8. افتح:
   http://localhost:3000/login

## الثيمات الجاهزة
من لوحة المصنع ترفع ZIP. المصنع يخزن ملفات الثيم منفصلة.
**مهم:** لا يوجد تحويل سحري لأي Theme خارجي إلى محرر ديناميكي؛ كل ثيم له HTML/CSS/JS وبنية مختلفة. للنسخة التجارية نستخدم "Theme Contract" موحداً، أو Adapter لكل Theme، بحيث تكون المتغيرات مثل:
{{store.name}}
{{store.hero_title}}
{{product.name}}
{{product.price}}
{{product.image_url}}
وبذلك يستطيع المصنع حقن بيانات المتجر داخل الثيم.

## ما ينقص قبل الإطلاق العام
- تخزين صور S3/Supabase Storage بدلاً من local uploads.
- HTTPS وsecure cookies.
- rate limiting وCSRF وvalidation أعمق.
- إدارة صفحات كاملة ومحرر أقسام Drag & Drop.
- رفع صور من المتصفح.
- كوبونات وشحن ودفع.
- إدارة حالات الطلبات.
- ربط دومينات العملاء وSSL.
- نسخ احتياطية ومراقبة.
- نظام اشتراكات وفواتير إن أردت بيع الخدمة SaaS.

هذه النقاط ليست نقصاً في الفكرة؛ هي خطوات Hardening/Production قبل استقبال عملاء حقيقيين.
