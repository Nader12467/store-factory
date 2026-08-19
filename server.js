require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const cookieSession = require("cookie-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const AdmZip = require("adm-zip");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const slugify = require("slugify");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const THEME_ROOT = path.join(ROOT, "themes");
const UPLOAD_ROOT = path.join(ROOT, "uploads");
fs.mkdirSync(THEME_ROOT, {recursive:true});
fs.mkdirSync(UPLOAD_ROOT, {recursive:true});

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const zipUpload = multer({ dest: path.join(UPLOAD_ROOT, "tmp") });

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({limit:"2mb"}));
app.use(express.urlencoded({extended:true}));
app.use(cookieSession({
  name:"factory_session",
  keys:[process.env.SESSION_SECRET || "dev-only-change-me"],
  httpOnly:true, sameSite:"lax", secure:false, maxAge: 1000*60*60*24*7
}));
app.use("/assets", express.static(path.join(ROOT,"public")));
app.use("/theme-files", express.static(THEME_ROOT));
app.use("/uploads", express.static(UPLOAD_ROOT));

const q = (text, params=[]) => pool.query(text, params);

function hashPassword(p){ return bcrypt.hash(p, 12); }
function safeSlug(s){ return slugify(String(s||"store"), {lower:true, strict:true, locale:"ar"}).slice(0,60) || crypto.randomBytes(4).toString("hex"); }
function requireAuth(role){
  return (req,res,next)=>{
    if(!req.session?.user) return res.status(401).json({error:"غير مسجل الدخول"});
    if(role && req.session.user.role!==role) return res.status(403).json({error:"ليس لديك صلاحية"});
    next();
  };
}
async function storeForOwner(req,res,next){
  if(!req.session?.user || !["owner","factory"].includes(req.session.user.role)) return res.status(401).json({error:"غير مسجل الدخول"});
  const r=await q("SELECT * FROM stores WHERE id=$1",[req.params.storeId]);
  if(!r.rows[0]) return res.status(404).json({error:"المتجر غير موجود"});
  if(req.session.user.role==="owner" && r.rows[0].owner_id!==req.session.user.id) return res.status(403).json({error:"هذا المتجر ليس تابعاً لحسابك"});
  req.store=r.rows[0]; next();
}

app.post("/api/auth/login", async (req,res)=>{
  const {email,password}=req.body;
  const r=await q("SELECT * FROM users WHERE email=$1",[email?.toLowerCase()]);
  if(!r.rows[0] || !(await bcrypt.compare(password||"",r.rows[0].password_hash))) return res.status(401).json({error:"الإيميل أو كلمة المرور غير صحيحة"});
  const u=r.rows[0]; req.session.user={id:u.id,email:u.email,role:u.role}; res.json(req.session.user);
});
app.post("/api/auth/logout",(req,res)=>{req.session=null;res.json({ok:true})});
app.get("/api/auth/me",(req,res)=>res.json(req.session?.user||null));

app.get("/api/themes", requireAuth("factory"), async (req,res)=>{
  const r=await q("SELECT * FROM themes ORDER BY uploaded_at DESC"); res.json(r.rows);
});
app.post("/api/themes", requireAuth("factory"), zipUpload.single("theme"), async (req,res)=>{
  if(!req.file) return res.status(400).json({error:"ارفع ملف ZIP"});
  const name=req.body.name?.trim()||path.basename(req.file.originalname,".zip");
  const slug=safeSlug(name)+"-"+crypto.randomBytes(3).toString("hex");
  const dir=path.join(THEME_ROOT,slug); fs.mkdirSync(dir,{recursive:true});
  try{
    const zip=new AdmZip(req.file.path); const root=path.resolve(dir);
    let entry="index.html";
    for(const e of zip.getEntries()){
      const target=path.resolve(dir,e.entryName);
      if(!target.startsWith(root+path.sep) && target!==root) throw new Error("مسار ZIP غير آمن");
      if(e.isDirectory) fs.mkdirSync(target,{recursive:true});
      else {fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,e.getData());}
      if(e.entryName.toLowerCase().endsWith("index.html") && entry==="index.html") entry=e.entryName;
    }
    const r=await q("INSERT INTO themes(name,slug,entry_file) VALUES($1,$2,$3) RETURNING *",[name,slug,entry]);
    fs.unlinkSync(req.file.path); res.json(r.rows[0]);
  }catch(e){fs.rmSync(dir,{recursive:true,force:true});try{fs.unlinkSync(req.file.path)}catch{};res.status(400).json({error:e.message})}
});

app.post("/api/stores", requireAuth("factory"), async (req,res)=>{
  const {name,email,password,themeId,primaryColor,logoUrl}=req.body;
  if(!name||!email||!password||!themeId) return res.status(400).json({error:"الاسم والإيميل والباسورد والثيم مطلوبة"});
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const ph=await hashPassword(password);
    const u=await client.query("INSERT INTO users(email,password_hash,role) VALUES($1,$2,'owner') RETURNING id,email,role",[email.toLowerCase(),ph]);
    const slug=safeSlug(name)+"-"+crypto.randomBytes(3).toString("hex");
    const s=await client.query("INSERT INTO stores(owner_id,name,slug,theme_id,primary_color,logo_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[u.rows[0].id,name,slug,themeId,primaryColor||"#111827",logoUrl||""]);
    await client.query("INSERT INTO pages(store_id,title,slug,content) VALUES($1,'من نحن','about','اكتب نبذة عن المتجر هنا.')",[s.rows[0].id]);
    await client.query("COMMIT"); res.json({...s.rows[0],owner_email:u.rows[0].email});
  }catch(e){await client.query("ROLLBACK");res.status(400).json({error:e.code==="23505"?"الإيميل مستخدم بالفعل":e.message})}finally{client.release()}
});
app.get("/api/factory/stores", requireAuth("factory"), async(req,res)=>{
  const r=await q(`SELECT s.*,u.email owner_email,t.name theme_name,
    (SELECT count(*) FROM products p WHERE p.store_id=s.id) product_count,
    (SELECT count(*) FROM orders o WHERE o.store_id=s.id) order_count
    FROM stores s LEFT JOIN users u ON u.id=s.owner_id LEFT JOIN themes t ON t.id=s.theme_id ORDER BY s.created_at DESC`);
  res.json(r.rows);
});

app.get("/api/stores/:storeId", async(req,res)=>{
  const r=await q("SELECT id,name,slug,theme_id,primary_color,logo_url,hero_title,hero_text FROM stores WHERE id=$1",[req.params.storeId]);
  if(!r.rows[0]) return res.status(404).json({error:"المتجر غير موجود"});
  res.json(r.rows[0]);
});
app.get("/api/stores/:storeId/products", async(req,res)=>{
  const r=await q("SELECT id,name,price,stock,image_url,description,active FROM products WHERE store_id=$1 AND active=true ORDER BY id DESC",[req.params.storeId]);res.json(r.rows);
});
app.get("/api/admin/stores/:storeId", requireAuth(), storeForOwner, async(req,res)=>{
  const p=await q("SELECT * FROM products WHERE store_id=$1 ORDER BY id DESC",[req.store.id]);
  const o=await q("SELECT * FROM orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 50",[req.store.id]);
  res.json({...req.store,products:p.rows,orders:o.rows});
});
app.put("/api/admin/stores/:storeId", requireAuth(), storeForOwner, async(req,res)=>{
  const allowed=["name","primary_color","logo_url","hero_title","hero_text"];
  const vals=allowed.map(k=>req.body[k]);
  const r=await q(`UPDATE stores SET name=COALESCE($1,name),primary_color=COALESCE($2,primary_color),
    logo_url=COALESCE($3,logo_url),hero_title=COALESCE($4,hero_title),hero_text=COALESCE($5,hero_text)
    WHERE id=$6 RETURNING *`,[...vals,req.store.id]);res.json(r.rows[0]);
});
app.post("/api/admin/stores/:storeId/products", requireAuth(), storeForOwner, async(req,res)=>{
  const {name,price,stock,image_url,description}=req.body;
  const r=await q("INSERT INTO products(store_id,name,price,stock,image_url,description) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[req.store.id,name,Number(price)||0,Number(stock)||0,image_url||"",description||""]);
  res.json(r.rows[0]);
});
app.put("/api/admin/stores/:storeId/products/:id", requireAuth(), storeForOwner, async(req,res)=>{
  const r=await q("UPDATE products SET name=COALESCE($1,name),price=COALESCE($2,price),stock=COALESCE($3,stock),image_url=COALESCE($4,image_url),description=COALESCE($5,description),active=COALESCE($6,active) WHERE id=$7 AND store_id=$8 RETURNING *",
    [req.body.name,req.body.price,req.body.stock,req.body.image_url,req.body.description,req.body.active,req.params.id,req.store.id]);
  if(!r.rows[0]) return res.status(404).json({error:"المنتج غير موجود"});res.json(r.rows[0]);
});
app.delete("/api/admin/stores/:storeId/products/:id", requireAuth(), storeForOwner, async(req,res)=>{
  await q("DELETE FROM products WHERE id=$1 AND store_id=$2",[req.params.id,req.store.id]);res.json({ok:true});
});
app.post("/api/stores/:storeId/orders", async(req,res)=>{
  const {customer_name,customer_phone,customer_address,items}=req.body;
  if(!customer_name||!customer_phone||!Array.isArray(items)||!items.length) return res.status(400).json({error:"بيانات الطلب ناقصة"});
  const ids=items.map(x=>Number(x.product_id)).filter(Boolean);
  const p=await q("SELECT id,name,price FROM products WHERE store_id=$1 AND id=ANY($2::int[]) AND active=true",[req.params.storeId,ids]);
  const map=new Map(p.rows.map(x=>[x.id,x])); let total=0;
  const normalized=items.map(x=>{const pr=map.get(Number(x.product_id));const qty=Math.max(1,Number(x.qty)||1);if(!pr)return null;total+=Number(pr.price)*qty;return {product_id:pr.id,name:pr.name,price:Number(pr.price),qty}}).filter(Boolean);
  if(!normalized.length)return res.status(400).json({error:"المنتجات غير متاحة"});
  const r=await q("INSERT INTO orders(store_id,customer_name,customer_phone,customer_address,items,total) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,total,status,created_at",
    [req.params.storeId,customer_name,customer_phone,customer_address||"",JSON.stringify(normalized),total]);
  res.json(r.rows[0]);
});

app.get("/api/themes/:slug/:file(*)",(req,res)=>{
  const base=path.resolve(path.join(THEME_ROOT,req.params.slug));
  const target=path.resolve(path.join(base,req.params.file));
  if(!target.startsWith(base+path.sep))return res.status(400).send("Invalid path");
  if(!fs.existsSync(target))return res.status(404).send("Not found");
  res.sendFile(target);
});
app.get("/login",(req,res)=>res.sendFile(path.join(ROOT,"public/login.html")));
app.get("/factory",(req,res)=>res.sendFile(path.join(ROOT,"public/factory.html")));
app.get("/admin/:storeId",(req,res)=>res.sendFile(path.join(ROOT,"public/admin.html")));
app.get("/store/:slug",async(req,res)=>{
  const r=await q("SELECT * FROM stores WHERE slug=$1",[req.params.slug]);if(!r.rows[0])return res.status(404).send("Store not found");
  res.sendFile(path.join(ROOT,"public/store.html"));
});
app.get("/",(req,res)=>res.redirect("/login"));
app.listen(PORT,()=>console.log("Store Factory: http://localhost:"+PORT));
