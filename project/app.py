import io
from PIL import Image, ImageOps
import os, sqlite3, secrets, hmac, html, json, base64, re
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from pathlib import Path
ROOT=Path(__file__).resolve().parent
os.chdir(ROOT)
PASSWORD=os.environ.get('ADMIN_PASSWORD','123456')
SESSIONS=set()
def db():
 c=sqlite3.connect('site.db'); c.row_factory=sqlite3.Row; return c
with db() as c:
 c.executescript('CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, path TEXT, he TEXT, ar TEXT); CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY, name TEXT, phone TEXT, message TEXT); CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);')
 if not c.execute('SELECT 1 FROM settings WHERE k="initialized"').fetchone():
  c.execute('INSERT INTO photos(path,he,ar) VALUES(?,?,?)',('success.png','יצחק – עבר תיאוריה באמצעות שמע','يتسحاق – اجتاز امتحان النظري الصوتي')); c.execute('INSERT INTO settings VALUES("initialized","1")')
 c.execute("INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)", ("tiktok", "https://www.tiktok.com/@abeerashqar"))
 for k,v in [('phone','+972542535317'),('whatsapp','972542535317'),('address_he','בית ספר דקל, חדרה'),('address_ar','مدرسة ديكل، الخضيرة')]:
  c.execute('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)',(k,v))
class Handler(BaseHTTPRequestHandler):
 def send(self,data,status=200,typ='application/json',cookie=None):
  if not isinstance(data,bytes): data=json.dumps(data,ensure_ascii=False).encode() if typ=='application/json' else data.encode()
  self.send_response(status); self.send_header('Content-Type',typ); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.send_header('Content-Length',str(len(data)))
  if cookie:self.send_header('Set-Cookie',cookie)
  self.end_headers(); self.wfile.write(data)
 def auth(self):return any(x.strip().removeprefix('session=') in SESSIONS for x in self.headers.get('Cookie','').split(';') if x.strip().startswith('session='))
 def do_GET(self):
  p=urlparse(self.path).path
  if p=='/api/public':
   with db() as c:self.send({'photos':[dict(x) for x in c.execute('SELECT * FROM photos ORDER BY id DESC')],'settings':{x['k']:x['v'] for x in c.execute('SELECT * FROM settings')}})
  elif p=='/api/leads':
   if not self.auth():return self.send({},401)
   with db() as c:self.send([dict(x) for x in c.execute('SELECT * FROM leads ORDER BY id DESC')])
  elif p in ('/','/admin','/about','/contact','/plans'):self.send((ROOT/'index.html').read_bytes(),typ='text/html; charset=utf-8')
  elif re.fullmatch(r'/static/[\w.-]+',p):
   f=ROOT/p.lstrip('/'); types={'.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'}
   if f.is_file() and f.suffix in types:return self.send(f.read_bytes(),typ=types[f.suffix])
   self.send({},404)
  else:self.send({},404)
 def do_POST(self):
  p=urlparse(self.path).path
  try:
   n=int(self.headers.get('Content-Length','0')); assert 0<n<12000000; d=json.loads(self.rfile.read(n))
   if p=='/api/login':
    if d.get('username')!='admin' or not PASSWORD or not hmac.compare_digest(str(d.get('password','')),PASSWORD):return self.send({'error':'Login failed'},401)
    t=secrets.token_hex(32); SESSIONS.add(t); return self.send({'ok':True},cookie='session='+t+'; HttpOnly; SameSite=Strict; Path=/'+('; Secure' if os.environ.get('HTTPS')=='1' else ''))
   if p=='/api/contact':
    vals=[str(d.get(k,'')).strip()[:1000] for k in ('name','phone','message')]; assert vals[0] and vals[1]
    with db() as c:c.execute('INSERT INTO leads(name,phone,message) VALUES(?,?,?)',vals)
   else:
    if not self.auth():return self.send({},401)
    with db() as c:
     if p=='/api/upload':
      assert d.get('consent') is True and all(0<len(str(d.get(k,'')).strip())<=300 for k in ('he','ar'))
      raw=base64.b64decode(d['image'].split(',',1)[1],validate=True); assert len(raw)<8000000
      with Image.open(io.BytesIO(raw)) as im:
       assert im.width*im.height<=25000000 and im.format in ('JPEG','PNG','WEBP'); im=ImageOps.exif_transpose(im).convert('RGB'); im.thumbnail((1800,1800)); buf=io.BytesIO(); im.save(buf,format='JPEG',quality=88); raw=buf.getvalue()
      ext='png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else 'jpg' if raw.startswith(b'\xff\xd8\xff') else 'webp' if raw[:4]==b'RIFF' and raw[8:12]==b'WEBP' else None; assert ext
      name=secrets.token_hex(16)+'.'+ext; (ROOT/'static'/name).write_bytes(raw); cur=c.execute('INSERT INTO photos(path,he,ar) VALUES(?,?,?)',(name,str(d['he']).strip(),str(d['ar']).strip())); c.commit(); return self.send({'ok':True,'id':cur.lastrowid})
     elif p=='/api/delete':
      row=c.execute('SELECT path FROM photos WHERE id=?',(int(d['id']),)).fetchone(); c.execute('DELETE FROM photos WHERE id=?',(int(d['id']),));
      if row and row['path']!='success.png':(ROOT/'static'/row['path']).unlink(missing_ok=True)
     elif p=='/api/edit-photo':
      assert all(0<len(str(d.get(k,'')).strip())<=300 for k in ('he','ar'))
      assert c.execute('SELECT 1 FROM photos WHERE id=?',(int(d['id']),)).fetchone()
      c.execute('UPDATE photos SET he=?,ar=? WHERE id=?',(str(d['he'])[:300],str(d['ar'])[:300],int(d['id'])))
     elif p=='/api/settings':
      for k in ('phone','whatsapp','tiktok','address','address_he','address_ar','about_he','about_ar','headline_he','headline_ar','intro_he','intro_ar','price_0','price_1','price_2'):
       if k not in d:continue
       v=str(d[k])[:2000]; assert not k.startswith('price_') or (v.isdigit() and 0<int(v)<=100000); c.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',(k,v))
     elif p=='/api/logout':
      for x in self.headers.get('Cookie','').split(';'):SESSIONS.discard(x.strip().removeprefix('session='))
     else:return self.send({},404)
   self.send({'ok':True})
  except Exception:self.send({'error':'לא ניתן לשמור. בדקו את הקובץ, הכיתובים והנתונים ונסו שוב.'},400)
if __name__=='__main__':ThreadingHTTPServer(('0.0.0.0',int(os.environ.get('PORT','8000'))),Handler).serve_forever()
