#!/usr/bin/env python3
"""Disposable local MariaDB + app copy; never loads checkout secrets or contacts production."""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def wait_port(number, process):
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError('Local test service exited; inspect temporary log before cleanup.')
        try:
            with socket.create_connection(('127.0.0.1', number), timeout=.1):
                return
        except OSError:
            time.sleep(.1)
    raise RuntimeError('Local test service did not start.')


def main():
    for executable in ['php', 'node', 'mariadbd', 'mariadb-install-db', 'mariadb']:
        if not shutil.which(executable):
            raise RuntimeError(f'Install {executable} to run isolated integration tests.')
    # Do not copy ignored config.php, .env, cookies, or any personal Codex config.
    with tempfile.TemporaryDirectory(prefix='notes-mcp-', dir='/private/tmp') as directory:
        temp = Path(directory)
        app = temp / 'app'
        app.mkdir()
        files = subprocess.check_output(['git', 'ls-files', '-co', '--exclude-standard', '-z'], cwd=ROOT).split(b'\0')
        for raw in set(files):
            if not raw:
                continue
            relative = Path(os.fsdecode(raw))
            if any(part.startswith('.') for part in relative.parts) or relative == Path('config.php'):
                continue
            source = ROOT / relative
            if source.is_file():
                target = app / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, target)
        (app / 'vendor').symlink_to(ROOT / 'vendor', target_is_directory=True)
        dbport, httpport, insecureport = port(), port(), port()
        (app / 'config.php').write_text("<?php\ndefine('DB_HOST','127.0.0.1');\ndefine('DB_USER','root');\n"
            "define('DB_PASS','');\ndefine('DB_NAME','notes');\n"
            f"ini_set('mysqli.default_port','{dbport}');\n")
        (app / 'login/validkeys.txt').write_text('browser-test-placeholder\n')
        env = dict(os.environ, NOTES_API_TOKEN='write-test-placeholder', NOTES_READ_API_TOKEN='read-test-placeholder',
                   NOTES_MCP_FIXTURE_RUN='1', NOTES_TEST_ASSUME_HTTPS='1', NOTES_TEST_VALIDATION_COOKIE='browser-test-placeholder')
        env.pop('NOTES_TEST_LOG_FILE', None)
        processes = []
        with (temp / 'services.log').open('w+') as log:
            try:
                data = temp / 'db'
                subprocess.run(['mariadb-install-db', '--no-defaults', f'--datadir={data}',
                                '--auth-root-authentication-method=normal', '--skip-test-db'],
                               check=True, stdout=log, stderr=log, env=env)
                db = subprocess.Popen(['mariadbd', '--no-defaults', f'--datadir={data}',
                    f'--socket={temp}/db.sock', f'--pid-file={temp}/db.pid', '--bind-address=127.0.0.1',
                    f'--port={dbport}', '--skip-log-bin', '--skip-name-resolve'], stdout=log, stderr=log, env=env)
                processes.append(db)
                wait_port(dbport, db)
                subprocess.run(['mariadb', '--no-defaults', '--host=127.0.0.1', f'--port={dbport}', '--user=root',
                                '--execute=CREATE DATABASE notes CHARACTER SET utf8mb4'], check=True, env=env)
                subprocess.run(['php', 'tests/mcp_fixtures.php'], cwd=app, env=env, check=True)
                for number, secure in [(httpport, '1'), (insecureport, '0')]:
                    serverenv = dict(env, NOTES_TEST_ASSUME_HTTPS=secure)
                    server = subprocess.Popen(['php', '-d', 'display_errors=0', '-d', 'log_errors=1', '-S',
                        f'127.0.0.1:{number}', '-t', 'public', 'tests/router.php'], cwd=app, env=serverenv, stdout=log, stderr=log)
                    processes.append(server)
                    wait_port(number, server)
                env.update(NOTES_TEST_BASE_URL=f'http://127.0.0.1:{httpport}',
                           NOTES_TEST_INSECURE_URL=f'http://127.0.0.1:{insecureport}', NOTES_TEST_APP=str(app))
                subprocess.run(['node', 'tests/mcp_http.test.mjs'], cwd=ROOT, env=env, check=True)
                subprocess.run(['php', 'tests/api_notes_integration.php'], cwd=app,
                               env=dict(env, NOTES_TEST_LOG_FILE=str(temp / 'services.log')), check=True)
                for test in ['tests/environment_test.php', 'tests/external_notes_guards.php', 'tests/app_config_test.php']:
                    subprocess.run(['php', test], cwd=app, env=env, check=True)
                log.flush()
                log.seek(0)
                contents = log.read()
                assert env['NOTES_READ_API_TOKEN'] not in contents and env['NOTES_API_TOKEN'] not in contents
                print('PASS: isolated MCP HTTP, REST, browser regression, and log privacy checks')
            except Exception:
                log.flush()
                # Service logs contain only local fixtures and placeholder configuration.
                log.seek(0)
                print(log.read()[-5000:])
                raise
            finally:
                for process in reversed(processes):
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == '__main__':
    main()
