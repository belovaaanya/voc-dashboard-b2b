"""Выбор проверок по путям (tools/checks.py): каждая группа, неизвестный путь и защита от дрейфа."""
import os
import sys
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import checks  # noqa: E402

ROOT = checks.ROOT
BASE = {"node --test", "tools/test_checks.py"}
DATA = {"tools/test_import.py", "tools/test_pipeline.py", "tools/test_csv_import.py",
        "tools/check_data.py --sample", "tools/xlsx_to_json.py"}
APP = {"app/test_app_services.py", "tools/test_local_import.py", "tools/test_local_start.py",
       "tools/test_llm_gateway.py", "tools/test_conclusion_eval.py", "tools/test_csv_import.py"}
EVERYTHING = {c.name for c in checks.CHECKS}


def selected(*paths):
    return {c.name for c in checks.select(list(paths))}


class Selection(unittest.TestCase):
    def test_nothing_changed_runs_nothing(self):
        self.assertEqual(selected(), set())

    def test_frontend_and_docs_run_only_the_base(self):
        for path in ("site/js/blocks/heatmap.js", "site/css/shell.css", "test/rules.test.js",
                     "docs/change-log.md", "AGENTS.md", "tools/visual_audit.mjs"):
            self.assertEqual(selected(path), BASE, path)

    def test_converter_runs_data_and_app(self):
        self.assertEqual(selected("tools/xlsx_to_json.py"), BASE | DATA | APP)

    def test_gitignore_runs_app(self):
        # test_llm_gateway и test_local_import проверяют, что токен и кэш реальных данных не попадут в git.
        self.assertEqual(selected(".gitignore"), BASE | APP)

    def test_app_runs_app_but_not_pipeline(self):
        self.assertEqual(selected("app/importer.py"), BASE | APP)
        self.assertEqual(selected("start.sh"), BASE | APP)

    def test_sample_and_fixtures_run_data(self):
        self.assertEqual(selected("data/voc-dashboard.xlsx"), BASE | DATA)
        self.assertEqual(selected("tools/fixtures/updated-rating-columns.json"), BASE | DATA)

    def test_ci_hooks_runner_and_requirements_run_everything(self):
        for path in (".github/workflows/deploy-pages.yml", ".githooks/pre-commit", "tools/checks.py",
                     "tools/requirements.txt", "app/requirements-services.txt"):
            self.assertEqual(selected(path), EVERYTHING, path)

    def test_unknown_path_runs_everything(self):
        self.assertEqual(selected("new-folder/thing.txt"), EVERYTHING)
        self.assertEqual(selected("site/index.html", "Makefile"), EVERYTHING)

    def test_glob_star_does_not_cross_folders(self):
        self.assertTrue(checks.matches("tools/a.py", "tools/*.py"))
        self.assertFalse(checks.matches("tools/sub/a.py", "tools/*.py"))
        self.assertFalse(checks.matches("docs/README.md", "*.md"))
        self.assertTrue(checks.matches("docs/README.md", "docs/"))


class ChildEnvironment(unittest.TestCase):
    def test_hook_git_variables_do_not_reach_checks(self):
        probe = checks.Check("probe", (sys.executable, "-c", "import os; print(os.environ.get('GIT_DIR', '-'))"), frozenset())
        with mock.patch.dict(os.environ, {"GIT_DIR": "/repo/.git", "GIT_INDEX_FILE": "/repo/.git/index"}):
            _, code, _, output = checks.run_one(probe)
        self.assertEqual((code, output.strip()), (0, "-"))


class Drift(unittest.TestCase):
    def registered(self):
        return {part for c in checks.CHECKS for part in c.command if part.endswith(".py")}

    def unregistered(self, extra=()):
        tests = [p.relative_to(ROOT).as_posix() for d in ("tools", "app") for p in (ROOT / d).glob("test_*.py")]
        return sorted((set(tests) | set(extra)) - self.registered())

    def test_every_python_test_is_registered(self):
        self.assertEqual(self.unregistered(), [])

    def test_unregistered_test_is_caught(self):
        self.assertEqual(self.unregistered(["tools/test_new.py"]), ["tools/test_new.py"])

    def test_every_check_script_exists(self):
        for part in self.registered():
            self.assertTrue((ROOT / part).is_file(), part)

    def test_hook_and_ci_call_the_runner_not_a_list(self):
        hook = (ROOT / ".githooks/pre-commit").read_text()
        workflow = (ROOT / ".github/workflows/deploy-pages.yml").read_text()
        for text, where in ((hook, "pre-commit"), (workflow, "deploy-pages.yml")):
            self.assertIn("tools/checks.py", text, where)
            self.assertNotIn("node --test", text, where)
            self.assertNotIn("test_pipeline", text, where)


if __name__ == "__main__":
    unittest.main(verbosity=1)
