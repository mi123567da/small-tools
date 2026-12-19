"""纯合成用例。在内存里构造音频和退出事件。"""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from runpy import run_path
import subprocess
import sys
import tempfile
import unittest

TOOL = Path(__file__).resolve().with_name("replay.py")
replay = run_path(str(TOOL))["replay"]


ORIGIN = datetime(2040, 1, 1, tzinfo=timezone.utc)
MAIN = 501
WORKER = 502
LOCK = 503


def ts(t):
    return (ORIGIN + timedelta(seconds=t)).isoformat()


def event(tag, **fields):
    return {"tag": tag, **fields}


BUSY = event("in_use", attempt=1, code_8889000a=True)
FAILED = event("restore", attempt=1, ok=False, unavailable=True, open_failed=True)
READY = event("restore", attempt=1, ok=True)
SLOW = [
    event("slow", ms=2800, samples=11200, rate=4000),
    event("recover_start"),
    event("recover", ok=True),
]
LINK = [event("connect_request"), event("0A"), event("0B"), event("connect", ok=True)]
PAIR = [event("begin", gen=1, ok=True), event("finish", gen=1, samples=28000, ok=True)]
NORMAL = [event("start"), READY, *SLOW, *LINK, *PAIR]


def frame(seq, win=None):
    rows = [
        {"src": "mock", "pid": MAIN, "n": index + 1, "ts": ts(index * 4), **row}
        for index, row in enumerate(seq)
    ]
    return {"diag": rows, "windows": win or []}


def inspect(seq, win=None):
    return replay(frame(seq, win))["C16"]


def result(seq):
    return inspect(seq)["summary"]["verified_cycles"]


def exit_case(worker=None):
    if worker is None:
        worker = WORKER
    data = frame([
        event("start"), event("auth", helper=worker), event("helper_stop", pid=worker),
        event("exit_request", normal_user_exit=True), event("cleanup", ok=True, ts=ts(12.1)),
        event("shutdown", ok=True, ts=ts(12.2)), event("exit", ok=True, ts=ts(12.3)),
    ])

    def add_run(kind, run, pid, steps):
        for index, (code, t) in enumerate(steps):
            row = dict(kind=kind, ts=ts(t), id=code, rec=100 * run + index)
            if code == 129:
                row["pid"] = pid
            else:
                row["run"] = run
            if code == 201:
                row["rc"] = 0
            data["windows"].append(row)

    add_run("lock", 1, LOCK, [(119, -8), (129, -6), (100, -5.8), (200, -5), (201, 20), (102, 21)])
    add_run("helper", 2, worker, [(129, 2), (100, 2.1), (200, 3), (201, 9), (102, 10)])
    data["windows"].append(dict(kind="system", ts=ts(22), id=7002, rec=1))
    return data


EX = dict(id=4689, role="main", rec=42, ts=ts(13.5), pid=MAIN, start=ts(0), complete=True)
SNAP = dict(kind="snapshot", role="main", ts=ts(14), pid=MAIN, start=ts(0), complete=True,
            seen_before=True, before=ts(11), same_instance_alive=False)


def archived_case():
    metrics = dict(ms=3000, samples=12000, rate=4000, pid=MAIN, extra="DO_NOT_ECHO")
    history = {
        "slow": [
            event("slow", n=1, **metrics), event("recover_start", n=2, **metrics),
            event("recover", n=3, ok=True, **metrics),
        ],
        "handshake": [event("0A", n=4, extra="DO_NOT_ECHO"), event("0B", n=5)],
        "connect": [dict(n=6, ts=ts(1), pid=MAIN, ok=True)],
        "pairs": [dict(begin=7, n=8, ts=ts(5), pid=MAIN, ms=4000, samples=25000, extra="DO_NOT_ECHO")],
    }
    return dict(frame([]), archive=history)


class Audio(unittest.TestCase):
    def test_happy_path(self):
        self.assertEqual(result(NORMAL),1)

    def test_busy_then_retry_passes(self):
        r = inspect([event('start')]+[BUSY]*5+NORMAL[1:])
        self.assertEqual((r['summary']['busy_retries'],r['summary']['verified_cycles']),(5,1))

    def test_busy_then_failure_does_not_promote(self):
        r = inspect([event('start')]+[BUSY]*5+[FAILED]+NORMAL[2:])
        c = r['instances'][0]['slow'][0]
        self.assertTrue(c['same_pid_data'])
        self.assertFalse(c['qualified'])
        self.assertEqual(c['state'],'endpoint_conflict')

    def test_new_success_can_clear_failure(self):
        self.assertEqual(result([event('start'),BUSY,FAILED,dict(READY,attempt=2)]+NORMAL[2:]),1)

    def test_attempt_isolation(self):
        s = inspect([BUSY,dict(BUSY,attempt=2),dict(BUSY,attempt=None),FAILED])['summary']
        self.assertEqual((s['busy_retries'],s['unassigned_busy']),(1,2))

    def test_same_id_used_for_new_attempt(self):
        s = inspect([BUSY,FAILED,BUSY,BUSY,READY])
        self.assertEqual([len(r['busy']) for r in s['instances'][0]['restores']],[1,2])

    def test_denial_after_link(self):
        s = inspect([FAILED]+LINK+[event('begin',ok=False,gen=1,not_selected=True)]+PAIR[1:])['summary']
        self.assertEqual((s['after_link_rejects'],s['complete_pairs']),(1,0))

    def test_reordered_handshake(self):
        self.assertEqual(result(NORMAL[:5]+[LINK[0],LINK[2],LINK[1],LINK[3]]+PAIR),0)

    def test_new_request_invalidates_partial_handshake(self):
        self.assertEqual(result(NORMAL[:8]+[LINK[0]]+NORMAL[8:]),0)

    def test_interrupt_between_packets_invalidates(self):
        self.assertEqual(result(NORMAL[:7]+[event('interrupt')]+NORMAL[7:]),0)

    def test_failed_recovery(self):
        self.assertEqual(result(NORMAL[:4]+[event('recover',ok=False)]+NORMAL[5:]),0)

    def test_ambiguous_recovery(self):
        self.assertEqual(result(NORMAL[:3]+[event('recover_start',samples=100)]+NORMAL[4:]),0)

    def test_slow_detection_threshold(self):
        self.assertEqual(result(NORMAL[:2]+[event('slow',ms=2500,samples=15000,rate=6000)]+NORMAL[3:]),0)

    def test_failed_link(self):
        self.assertEqual(result(NORMAL[:8]+[event('connect',ok=False)]+PAIR),0)

    def test_reconnect_after_success_cannot_reuse_old_recovery(self):
        self.assertEqual(result(NORMAL[:-2]+LINK+PAIR),0)

    def test_begin_finish_generation(self):
        self.assertEqual(result(NORMAL[:-1]+[dict(PAIR[1],gen=2)]),0)

    def test_zero_or_unavailable_samples(self):
        for count in (0, None, 23999):
            with self.subTest(samples=count):
                self.assertEqual(result(NORMAL[:-1]+[dict(PAIR[1],samples=count)]),0)

    def test_duration_and_rate_boundary(self):
        def run(ms,count):
            end=(ORIGIN+timedelta(seconds=36,milliseconds=ms)).isoformat()
            return result(NORMAL[:-1]+[dict(PAIR[1],ts=end,samples=count)])
        self.assertEqual([run(2499,15000),run(2500,14999),run(2500,15000)],[0,0,1])

    def test_microsecond_duration_and_rate(self):
        for micros, samples, expected in (
            (2_499_600, 15_000, False),
            (2_499_999, 15_000, False),
            (2_500_000, 15_000, True),
            (2_500_001, 15_000, False),
            (2_500_400, 15_000, False),
            (2_500_400, 15_002, False),
            (2_500_400, 15_003, True),
            (2_500_500, 15_003, True),
            (2_500_501, 15_003, False),
        ):
            with self.subTest(micros=micros, samples=samples):
                data = frame(NORMAL)
                start = datetime.fromisoformat(data["diag"][-2]["ts"])
                end = start + timedelta(microseconds=micros)
                data["diag"][-1].update(ts=end.isoformat(), samples=samples)
                result = replay(data)["C16"]
                pair = result["instances"][0]["pairs"][0]
                self.assertEqual(pair["qualified"], expected)
                self.assertEqual(pair["approx_rate"], round(samples * 1_000_000 / micros))
                self.assertEqual(result["summary"]["qualified_pairs"], int(expected))
                self.assertEqual(result["summary"]["verified_cycles"], int(expected))

    def test_short_first_then_valid_next(self):
        short=dict(PAIR[1],ts=(ORIGIN+timedelta(seconds=36.454)).isoformat(),samples=5520)
        self.assertEqual(result(NORMAL[:-1]+[short]+[dict(r,gen=2) for r in PAIR]),1)

    def test_interrupted_pair(self):
        self.assertEqual(result(NORMAL[:-1]+[event('interrupt'),PAIR[1]]),0)

    def test_duplicate_start_same_pid(self):
        self.assertEqual(result(NORMAL[:-2]+[event('start')]+PAIR),0)

    def test_other_pid_takeover(self):
        self.assertEqual(result(NORMAL[:-2]+[dict(r,pid=101) for r in PAIR]+PAIR),0)

    def test_cross_pid_finish(self):
        self.assertEqual(result(NORMAL[:-1]+[dict(PAIR[1],pid=11)]),0)

    def test_boot_boundary(self):
        w=[{'kind':'system','id':12,'rec':1,'ts':(ORIGIN+timedelta(seconds=35)).isoformat()}]
        self.assertEqual(inspect(NORMAL,w)['summary']['verified_cycles'],0)

    def test_exit_invalidates(self):
        self.assertEqual(result(NORMAL[:-2]+[event('exit_request')]+PAIR),0)

    def test_reversed_time(self):
        with self.assertRaises(ValueError):
            inspect(NORMAL[:-1]+[dict(PAIR[1],ts=ORIGIN.isoformat())])

    def test_duplicate_line(self):
        with self.assertRaises(ValueError):
            inspect(NORMAL[:-1]+[dict(PAIR[1],n=10)])

    def test_overlapping_logs(self):
        with self.assertRaises(ValueError):
            inspect(NORMAL[:2]+[dict(SLOW[0],src='D2')]+NORMAL[3:])

    def test_contiguous_rollover(self):
        self.assertEqual(result(NORMAL[:-1]+[dict(PAIR[1],src='D2',n=1)]),1)


class Exit(unittest.TestCase):
    def setUp(self):
        self.data=exit_case()

    def row(self,*o):
        self.data['observations']=list(o)
        return replay(self.data)['C17']['exits'][0]

    def test_app_ack_is_not_os_exit(self):
        r=self.row()
        self.assertTrue(r['traced'])
        self.assertFalse(r['os_termination'])
        self.assertFalse(r['verified'])

    def test_matched_os_exit(self):
        self.assertTrue(self.row(EX)['verified'])

    def test_before_after_snapshot(self):
        self.assertTrue(self.row(SNAP)['verified'])

    def test_still_present(self):
        r=self.row(dict(SNAP,same_instance_alive=True))
        self.assertEqual(r['main_status'],'still_present')
        self.assertFalse(r['verified'])

    def test_mismatched_or_incomplete_observations(self):
        for sample in (dict(EX,start=ts(-2)),dict(EX,pid=13),dict(EX,role='helper'),
                       dict(EX,ts=ts(11)),dict(EX,ts=ts(180)),dict(EX,complete=False),
                       dict(SNAP,before=ts(13)),dict(SNAP,seen_before=False)):
            with self.subTest(o=sample):
                self.assertFalse(self.row(sample)['os_termination'])

    def test_shutdown_between_ack_snapshot(self):
        self.data['windows'].append(dict(kind='system',id=13,ts=ts(13),rec=3))
        self.assertFalse(self.row(SNAP)['verified'])

    def test_conflict(self):
        self.assertEqual(self.row(EX,dict(SNAP,same_instance_alive=True))['main_status'],'conflict')

    def test_missing_user_context(self):
        del self.data['diag'][3]['normal_user_exit']
        self.assertFalse(self.row(EX)['verified'])

    def test_main_pid_cannot_also_prove_helper_stop(self):
        self.data = exit_case(worker=MAIN)
        for evidence in (EX, SNAP):
            with self.subTest(evidence=evidence):
                row = self.row(evidence)
                self.assertTrue(row["os_termination"])
                self.assertTrue(row["independent_lock"])
                self.assertFalse(row["verified"])
                self.assertFalse(row["helper_stopped"])
                self.assertFalse(row["traced"])

    def test_wrong_stop_pid(self):
        self.data['diag'][2]['pid']=89
        self.assertFalse(self.row(EX)['helper_stopped'])

    def test_nonzero_rc(self):
        self.data['windows'][9]['rc']=1
        self.assertFalse(self.row(EX)['helper_stopped'])

    def test_ambiguous_pid_binding(self):
        self.data['windows'].append(dict(self.data['windows'][6],pid=99,rec=190))
        self.assertFalse(self.row(EX)['helper_stopped'])

    def test_no_logon_trigger(self):
        self.data['windows'].pop(0)
        self.assertFalse(self.row(EX)['independent_lock'])

    def test_other_lock_instance(self):
        self.data['windows'][4]['run']=3
        self.assertFalse(self.row(EX)['independent_lock'])

    def test_duplicate_task_record(self):
        self.data['windows'].append(self.data['windows'][2])
        with self.assertRaises(ValueError):
            self.row(EX)

    def test_ack_without_cleanup(self):
        self.data['diag'].pop(4)
        self.assertFalse(self.row(EX)['verified'])

    def test_unknown_open_request(self):
        self.data['diag'].pop(3)
        self.assertFalse(self.row(EX)['verified'])


class Archive(unittest.TestCase):
    def test_historical_pairs_do_not_verify_handshake(self):
        result = replay(archived_case())["C16"]
        self.assertEqual(result["summary"]["archive_same_pid_data"], 1)
        self.assertEqual(result["summary"]["verified_cycles"], 0)
        self.assertTrue(result["archive"][0]["ordered_packet_lines"])
        self.assertFalse(result["archive"][0]["verified_packet_pid"])
        self.assertFalse(result["archive"][0]["qualified"])

    def test_unrelated_fields_are_excluded(self):
        self.assertNotIn("DO_NOT_ECHO", json.dumps(replay(archived_case())))

    def test_pid_change_ends_evidence(self):
        source = archived_case()
        pairs = source["archive"]["pairs"]
        pairs.insert(0, dict(pairs[0], pid=WORKER))
        pairs[1].update(n=10, begin=9, ts=ts(10))
        result = replay(source)["C16"]["archive"][0]
        self.assertFalse(result["same_pid_qualified"])
        self.assertEqual(result["first_other_pid"]["pid"], WORKER)


class Validation(unittest.TestCase):
    def test_empty_version_uses_unknown(self):
        summary = inspect([event("start", version=None), event("start", version="A")])["summary"]
        self.assertEqual(summary["versions"], {"unknown": 1, "A": 1})

    def test_zero_is_a_valid_task_identifier(self):
        data = exit_case()
        for row in data["windows"]:
            if row.get("run") == 2:
                row["run"] = 0
        self.assertTrue(replay(data)["C17"]["exits"][0]["helper_stopped"])

    def test_bad_rows_are_located(self):
        for change, field in [
            ({"pid": False}, "pid"), ({"n": 1}, "n"),
            ({"ts": "2040-01-01T00:00:00"}, "ts"), ({"ts": ts(-1)}, "ts"),
            ({"attempt": {}}, "attempt"), ({"ok": "false"}, "ok"),
            ({"src": []}, "src"), ({"tag": "DO_NOT_ECHO"}, "tag"),
        ]:
            with self.subTest(field=field):
                data = frame(NORMAL)
                data["diag"][1].update(change)
                with self.assertRaisesRegex(ValueError, r"diag\[1\]\." + field):
                    replay(data)

    def test_bad_record_containers(self):
        for name, value, pattern in [
            ("diag", None, "diag"), ("windows", {}, "windows"),
            ("observations", [13], r"observations\[0\]"),
            ("archive", {"slow": []}, r"archive\."),
        ]:
            with self.subTest(name=name):
                data = frame(NORMAL)
                data[name] = value
                with self.assertRaisesRegex(ValueError, pattern):
                    replay(data)

    def test_bool_cannot_impersonate_a_number(self):
        for index, key in [(2, "samples"), (2, "ms"), (2, "rate"), (-1, "gen"), (-1, "samples")]:
            with self.subTest(key=key):
                data = frame(NORMAL)
                data["diag"][index][key] = True
                with self.assertRaisesRegex(ValueError, key):
                    replay(data)

    def test_duplicate_task_record_located(self):
        data = exit_case()
        data["windows"][3]["rec"] = data["windows"][1]["rec"]
        with self.assertRaisesRegex(ValueError, r"windows\[3\]\.rec"):
            replay(data)

    def test_bad_observation_is_located(self):
        data = exit_case()
        data["observations"] = [dict(SNAP, before="DO_NOT_ECHO")]
        with self.assertRaisesRegex(ValueError, r"observations\[0\]\.before"):
            replay(data)

    def test_archive_order_is_checked(self):
        data = archived_case()
        data["archive"]["handshake"][1]["n"] = 2
        with self.assertRaisesRegex(ValueError, r"archive\.handshake\[1\]\.n"):
            replay(data)


class Cli(unittest.TestCase):
    def setUp(self):
        self.tool = TOOL
        folder = tempfile.TemporaryDirectory(dir=self.tool.parent, prefix="模拟 事件 ")
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.source = self.folder / "输入 示例.json"
        self.source.write_text(json.dumps(frame(NORMAL)), encoding="utf-8-sig")

    def cli(self, *options, raw=b"", code=0):
        run = subprocess.run(
            [sys.executable, "-I", "-S", "-B", str(self.tool), *options],
            cwd=self.folder, input=raw, capture_output=True, timeout=10,
        )
        output = run.stdout.decode("utf-8")
        error = run.stderr.decode("utf-8")
        self.assertEqual(run.returncode, code, (output, error))
        self.assertNotIn("Traceback", error)
        self.assertNotIn("DO_NOT_ECHO", error)
        if code:
            self.assertEqual(output, "")
            self.assertTrue(error)
            return error
        self.assertEqual(error, "")
        return output

    def test_explicit_source_required(self):
        self.cli(code=2)
        self.cli("DO_NOT_ECHO.json", code=2)
        self.cli(str(self.source), "--verify", code=2)

    def test_bom_spaces_and_stdin(self):
        default = json.loads(self.cli(self.source))
        self.assertEqual(default["C16"]["verified_cycles"], 1)
        text = self.cli("-", "--detail", raw=self.source.read_bytes())
        self.assertEqual(default["C16"], json.loads(text)["C16"]["summary"])

    def test_compare_explicit_report(self):
        report = self.folder / "期望 输出.json"
        report.write_bytes(self.cli(self.source).encode("utf-8"))
        self.assertEqual(self.cli(self.source, "--verify", report).encode("utf-8"), report.read_bytes())
        different = json.loads(report.read_text(encoding="utf-8"))
        different["C16"]["verified_cycles"] = True
        report.write_text(json.dumps(different), encoding="utf-8")
        self.cli(self.source, "--verify", report, code=1)

    def test_syntax_and_encoding(self):
        error = self.cli("-", raw=b'{\n"diag": DO_NOT_ECHO\n}', code=2)
        self.assertIn("第 2 行", error)
        self.assertIn("列", error)
        self.assertIn("UTF-8", self.cli("-", raw=b'\xff\xfe', code=2))

    def test_schema_failure_stops_without_partial_report(self):
        rows = frame(NORMAL)
        rows["diag"][-1]["pid"] = "DO_NOT_ECHO"
        self.assertIn("diag[10].pid", self.cli("-", raw=json.dumps(rows).encode(), code=2))

    def test_nonstandard_json(self):
        for raw in (b'{"diag":[],"diag":[],"windows":[]}', b'{"diag":[],"windows":[],"a":NaN}',
                    b'{"diag":[],"windows":[],"a":1e400}', b'[' * 2000 + b']' * 2000):
            with self.subTest(length=len(raw)):
                self.cli("-", raw=raw, code=2)

    def test_jsonl_physical_lines(self):
        rows = frame(NORMAL)["diag"]
        raw = "\n\n".join(map(json.dumps, rows)).encode()
        self.assertEqual(json.loads(self.cli("-", "--jsonl", raw=raw))["C16"]["verified_cycles"], 1)
        for bad in [b'DO_NOT_ECHO', b'{"pid":false}', b'null', json.dumps(rows[0]).encode()]:
            with self.subTest(bad=bad):
                error = self.cli("-", "--jsonl", raw=raw + b"\n\n" + bad, code=2)
                self.assertIn("第 23 行", error)
        self.cli("-", "--jsonl", raw=b" \n\n", code=2)


if __name__ == "__main__":
    unittest.main()
