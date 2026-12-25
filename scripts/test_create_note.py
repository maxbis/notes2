"""Create one test note on production."""
import json
import os
from getpass import getpass
from http.client import HTTPSConnection

token =  '62c39308bad7cbd917b4159c1c75bc121b9474f161a63f1f9383ccbc948160ex'
body = {"title": "Python API test", "content_html": "<p>Hello from Python!</p>"}

conn = HTTPSConnection("notes.qool.ovh", timeout=15)
conn.request("POST", "/api/notes.php", json.dumps(body), {
    "Authorization": f"Bearer {token}",
    "Content-Type": "application/json",
})
response = conn.getresponse()
print(response.status, response.read().decode())
conn.close()
