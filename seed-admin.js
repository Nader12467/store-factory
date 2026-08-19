require("dotenv").config();
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
(async()=>{
 const p=new Pool({connectionString:process.env.DATABASE_URL});
 const email=process.env.FACTORY_EMAIL||"admin@example.com";
 const pass=process.env.FACTORY_PASSWORD||"ChangeMe123!";
 const hash=await bcrypt.hash(pass,12);
 await p.query("INSERT INTO users(email,password_hash,role) VALUES($1,$2,'factory') ON CONFLICT(email) DO UPDATE SET password_hash=EXCLUDED.password_hash,role='factory'",[email,hash]);
 console.log("Factory account:",email);
 await p.end();
})();