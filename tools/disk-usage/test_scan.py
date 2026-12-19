"""用当前工作目录下的临时样本测试 scan.py。"""

from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("scan", Path(__file__).with_name("scan.py"))
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)


class ScanTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="测试 空间 ", dir=Path.cwd())
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base / "演示 文件夹"
        self.root.mkdir()

    def cli(self, *args, code=0):
        result = subprocess.run(
            [sys.executable, "-I", "-B", scan.__file__, *map(str, args)],
            cwd=self.base, capture_output=True, encoding="utf-8", timeout=15,
        )
        self.assertEqual(result.returncode, code, result.stderr)
        for stream in (result.stdout, result.stderr):
            self.assertNotIn(self.base.name, stream)
            self.assertNotIn(self.root.name, stream)
        return result.stdout

    def test_totals_grouping_and_top(self):
        nested = self.root / "图片 A" / "二级"
        nested.mkdir(parents=True)
        (nested / "样本.dat").write_bytes(b"x" * 7)
        (self.root / "空目录").mkdir()
        (self.root / "a").write_bytes(b"x" * 7)
        (self.root / "b").write_bytes(b"")
        before = set(self.base.rglob("*"))
        report = json.loads(self.cli(self.root.name, "--top", 2, "--json"))
        self.assertEqual(set(self.base.rglob("*")), before)
        self.assertEqual((report["directories"], report["files"], report["bytes"]), (4, 3, 14))
        self.assertEqual(report["groups"], [
            dict(path=".", files=2, bytes=7), dict(path="图片 A", files=1, bytes=7),
        ])
        self.assertEqual(report["largest"], [
            dict(path="a", bytes=7), dict(path="图片 A/二级/样本.dat", bytes=7),
        ])

    def test_multiple_exclusions(self):
        for name in ("甲", "乙"):
            folder = self.root / name / "缓存"
            folder.mkdir(parents=True)
            (folder / "x").write_bytes(b"123")
        (self.root / "跳过 文件").write_bytes(b"456")
        report = json.loads(self.cli(self.root, "--exclude", "甲/缓存",
                                     "--exclude", "跳过 文件", "--json"))
        self.assertEqual(report["skipped"]["excluded"], 2)
        self.assertEqual(report["largest"], [dict(path="乙/缓存/x", bytes=3)])
        self.assertEqual(report["directories"], 4)

    def test_hard_links(self):
        source = self.root / "原文件"
        source.write_bytes(b"abc")
        (self.root / "另一个名字").hardlink_to(source)
        report = json.loads(self.cli(self.root, "--json"))
        self.assertEqual((report["files"], report["bytes"]), (2, 6))
        self.assertEqual((report["unique_files"], report["unique_bytes"]), (1, 3))

    def test_links_and_cycles(self):
        sibling = self.base / "同级"
        (sibling / "下级").mkdir(parents=True)
        (sibling / "下级" / "越界").write_bytes(b"secret")
        for name, target in (("指向外部", sibling), ("循环", self.root)):
            link = self.root / name
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(target), str(link))
                self.addCleanup(link.rmdir)
            else:
                link.symlink_to(target, target_is_directory=True)
        report = json.loads(self.cli(self.root, "--json"))
        self.assertEqual(report["skipped"]["links"], 2)
        self.assertEqual((report["files"], report["directories"]), (0, 1))
        self.cli(self.root / "循环", code=2)
        self.cli(self.root / "指向外部" / "下级", code=2)
        self.cli(self.root, "--output", self.root / "指向外部" / "报告", code=2)
        self.assertFalse((sibling / "报告").exists())

    def test_only_new_output(self):
        (self.root / "文件 名").write_bytes(b"data")
        output = self.base / "汇总 表.json"
        self.assertEqual(self.cli(self.root, "--json", "--output", output), "")
        saved = output.read_text(encoding="utf-8")
        self.assertEqual(json.loads(saved)["largest"], [dict(path="文件 名", bytes=4)])
        self.assertNotIn(str(self.base.name), saved)
        self.cli(self.root, "--output", output, code=2)
        self.assertEqual(output.read_text(encoding="utf-8"), saved)
        self.assertIn("文件 名", self.cli(self.root))

    def test_invalid_arguments(self):
        self.cli(code=2)
        self.cli(self.root / "不存在", code=2)
        self.cli(self.root, "--top", 0, code=2)
        self.cli(self.root, "--exclude", self.root, code=2)
        self.cli(self.root, "--exclude", "../越界", code=2)
        self.cli(self.root, "--unknown", self.base, code=2)

    def test_empty(self):
        report = json.loads(self.cli(self.root, "--json"))
        self.assertEqual((report["directories"], report["files"], report["bytes"]), (1, 0, 0))
        self.assertEqual((report["groups"], report["largest"]), ([], []))

    def test_refuse_volume_root_before_scan(self):
        with mock.patch.object(scan, "local_path", return_value=Path(self.base.anchor)), \
                mock.patch.object(scan, "scan", side_effect=AssertionError), \
                mock.patch.object(sys, "argv", ["scan.py", "模拟卷根目录"]), \
                redirect_stderr(io.StringIO()):
            self.assertEqual(scan.main(), 2)

    def test_offline_metadata(self):
        for flag in (0x1000, 0x40000, 0x400000):
            metadata = mock.Mock(st_mode=0o100644, st_file_attributes=flag)
            self.assertEqual(scan.skip_reason(metadata), "offline")

    def test_reject_network_syntax_before_lookup(self):
        with mock.patch.object(scan, "local_drive", side_effect=AssertionError), \
                mock.patch.object(Path, "lstat", side_effect=AssertionError):
            for prefix in ("//", "\\\\"):
                with self.assertRaises(scan.UsageError):
                    scan.local_path(prefix + "模拟/共享")

    @unittest.skipUnless(os.name == "nt", "Windows 盘符类型检查")
    def test_reject_mapped_drive(self):
        with mock.patch.object(scan, "local_drive", return_value=False):
            with self.assertRaises(scan.UsageError):
                scan.local_path(str(self.root))

    def test_partial_result(self):
        (self.root / "不可读").mkdir()
        (self.root / "可读").write_bytes(b"ok")
        original = os.scandir

        def deny_one(path):
            if Path(path).name == "不可读":
                raise PermissionError(str(path))
            return original(path)

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(os, "scandir", deny_one), \
                mock.patch.object(sys, "argv", ["scan.py", str(self.root), "--json"]), \
                redirect_stdout(out), redirect_stderr(err):
            self.assertEqual(scan.main(), 1)
        report = json.loads(out.getvalue())
        self.assertEqual(report["error_paths"], ["不可读"])
        self.assertEqual((report["skipped"]["errors"], report["bytes"]), (1, 2))
        self.assertNotIn(self.base.name, out.getvalue() + err.getvalue())


if __name__ == "__main__":
    unittest.main()
