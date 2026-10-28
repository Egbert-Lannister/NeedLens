import unittest
from fastapi.testclient import TestClient
from server import create_app

TOKEN = "test-only-document-extraction-token"


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(create_app(TOKEN))
        self.client.__enter__()
        self.headers = {"Authorization": "Bearer " + TOKEN}

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def test_requires_token(self):
        self.assertEqual(self.client.get('/health').status_code, 401)
        self.assertEqual(self.client.post('/extract', json={"html": "x"}).status_code, 401)

    def test_excluded_ancestors_cannot_supply_body_or_fallback_title(self):
        wrappers = [('template', ''), ('nav', ''), ('footer', ''),
                    ('div', 'role="navigation"'), ('div', 'class="yclinks"'),
                    ('div', 'hidden'), ('div', 'aria-hidden="true"')]
        for tag, attrs in wrappers:
            with self.subTest(tag=tag, attrs=attrs):
                html = (f'<{tag} {attrs}><div><article><h1>HIDDEN TITLE</h1>'
                        + 'HIDDEN CONTENT. ' * 12 + f'</article></div></{tag}>'
                        + '<main><h1>Visible title</h1>' + 'REAL EVIDENCE. ' * 12 + '</main>')
                result = self.client.post('/extract', headers=self.headers, json={"html": html})
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json()['title'], 'Visible title')
                self.assertIn('REAL EVIDENCE', result.json()['content'])
                self.assertNotIn('HIDDEN', result.json()['content'])

    def test_head_metadata_remains_available_but_template_metadata_does_not(self):
        html = ('<template><meta property="og:title" content="Hidden metadata"></template>'
                '<head><title>Head title</title></head><body><p>Visible body</p></body>')
        result = self.client.post('/extract', headers=self.headers, json={"html": html}).json()
        self.assertEqual(result['title'], 'Head title')
        self.assertEqual(result['content'], 'Visible body')

    def test_only_excluded_content_does_not_become_evidence(self):
        result = self.client.post('/extract', headers=self.headers, json={"html": '<template><article>' + 'HIDDEN. ' * 20 + '</article></template>'}).json()
        self.assertEqual(result['content'], '')

    def test_html_and_health(self):
        self.assertEqual(self.client.get('/health', headers=self.headers).json()['protocol'], 'document-extract-v1')
        result = self.client.post('/extract', headers=self.headers, json={"html": "<title>中文</title><p>Evidence</p>"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()['title'], '中文')
        self.assertIn('Evidence', result.json()['content'])

    def test_limits_and_recovery(self):
        self.assertEqual(self.client.post('/extract', headers=self.headers, json={"html": 'x' * 2_000_001}).status_code, 413)
        self.assertEqual(self.client.post('/extract', headers={**self.headers, 'Content-Type': 'application/json'}, content=b' ' * 4_000_001).status_code, 413)
        self.assertEqual(self.client.post('/extract', headers=self.headers, json={"html": '<div>' * 200}).status_code, 422)
        self.assertEqual(self.client.post('/extract', headers=self.headers, json={"html": 'Recovered'}).status_code, 200)

    def test_invalid_payload_and_no_url_fetch(self):
        for payload in [{"url": "http://127.0.0.1"}, {"html": None}, {"html": 'x', "userId": 'extra'}, []]:
            self.assertEqual(self.client.post('/extract', headers=self.headers, json=payload).status_code, 422)
        self.assertEqual(self.client.post('/extract', headers=self.headers, content='invalid').status_code, 415)

    def test_missing_token_rejects_startup(self):
        with self.assertRaises(RuntimeError):
            with TestClient(create_app("")):
                pass


if __name__ == '__main__':
    unittest.main()
