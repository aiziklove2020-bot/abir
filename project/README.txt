Install: python -m pip install -r requirements.txt
Run: python app.py
Public: http://localhost:8000/
Admin: http://localhost:8000/admin
Initial login: admin / 123456. Set ADMIN_PASSWORD to a strong password before deployment. Use HTTPS=1 behind HTTPS reverse proxy. Persist site.db and static directory; back up both.
