"""从明确指定的脱敏事件离线复核音频恢复和进程退出。"""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import sys

MIN_MS = 2500
MIN_RATE = 6000
GAP = 5

DIAG_TAGS = {
    "start", "auth", "helper_stop", "exit_request", "cleanup", "shutdown", "exit",
    "in_use", "restore", "interrupt", "slow", "recover_start", "recover",
    "connect_request", "0A", "0B", "connect", "begin", "finish",
}
RESULT_TAGS = {"restore", "recover", "connect", "begin", "finish", "cleanup", "shutdown", "exit"}


class InputError(ValueError):
    """可直接展示的错误，只含输入位置和静态说明。"""


def dt(s):
    value = datetime.fromisoformat(s)
    if value.tzinfo is None:
        raise ValueError("missing offset")
    return value.astimezone(timezone.utc)


def require(row, path, keys):
    for key in keys:
        if row.get(key) is None:
            raise InputError(f"{path}.{key} 缺失或为 null")


def check_row(row, path, required):
    if not isinstance(row, dict):
        raise InputError(f"{path} 应为事件对象")
    require(row, path, required)
    for key, value in row.items():
        if value is None:
            continue
        reason = None
        if key in ("ts", "start", "before"):
            try:
                dt(value)
            except (ValueError, TypeError, OverflowError):
                reason = "应为带时区偏移的 ISO 8601 时间"
        elif key in ("n", "pid", "rec", "helper", "begin"):
            if type(value) is not int or not 0 < value < 2**63:
                reason = "应为正整数（最多 63 位二进制数）"
        elif key in ("id", "gen", "samples"):
            if type(value) is not int or not 0 <= value < 2**63:
                reason = "应为非负整数（最多 63 位二进制数）"
        elif key in ("ms", "rate"):
            if type(value) not in (int, float) or not 0 <= value < 2**63:
                reason = "应为范围内的非负数"
        elif key in ("ok", "unavailable", "open_failed", "code_8889000a", "not_selected",
                     "normal_user_exit", "seen_before", "same_instance_alive", "complete"):
            if type(value) is not bool:
                reason = "应为 true 或 false"
        elif key in ("tag", "role", "kind", "src", "version"):
            if not isinstance(value, str) or not value.strip():
                reason = "应为非空字符串"
        elif key in ("attempt", "run"):
            if not (type(value) is int or isinstance(value, str) and value.strip()):
                reason = "应为整数或非空字符串"
        elif key == "rc" and type(value) is not int:
            reason = "应为整数"
        if reason:
            raise InputError(f"{path}.{key} {reason}")


def rows_in(data, name, prefix="", optional=False):
    rows = data.get(name, []) if optional else data.get(name)
    if not isinstance(rows, list):
        raise InputError(f"{prefix}{name} 应为数组")
    return rows


def check_diag(row, path):
    check_row(row, path, ("ts", "src", "pid", "n", "tag"))
    tag = row["tag"]
    if tag not in DIAG_TAGS:
        raise InputError(f"{path}.tag 不是支持的诊断事件")
    if tag in RESULT_TAGS:
        require(row, path, ("ok",))
    if tag == "slow":
        require(row, path, ("ms", "samples"))
    if tag in ("begin", "finish") and row["ok"]:
        require(row, path, ("gen",))


def check_windows(rows):
    seen = {}
    for i, row in enumerate(rows):
        path = f"windows[{i}]"
        check_row(row, path, ("kind", "rec", "id", "ts"))
        if row["kind"] not in ("system", "helper", "lock"):
            raise InputError(f"{path}.kind 应为 system、helper 或 lock")
        # 系统和计划任务分属两个事件通道。helper 与 lock 共用任务记录号。
        key = (row["kind"] == "system", row["rec"])
        if key in seen:
            raise InputError(f"{path}.rec 与 windows[{seen[key]}].rec 重复")
        seen[key] = i


def check_archive(archive):
    if archive is None:
        return
    if not isinstance(archive, dict):
        raise InputError("archive 应为对象")
    required = {
        "slow": ("n", "pid", "tag", "ms", "samples", "rate"),
        "connect": ("n", "pid", "ts", "ok"),
        "pairs": ("n", "pid", "ts", "begin", "ms", "samples"),
        "handshake": ("n", "tag"),
    }
    for name, keys in required.items():
        previous_n, last_time = 0, None
        for i, row in enumerate(rows_in(archive, name, "archive.")):
            path = f"archive.{name}[{i}]"
            check_row(row, path, keys)
            if row["n"] <= previous_n:
                raise InputError(f"{path}.n 应严格递增")
            previous_n = row["n"]
            if row.get("ts") is not None:
                t = dt(row["ts"])
                if last_time and t < last_time:
                    raise InputError(f"{path}.ts 早于同组上一条记录")
                last_time = t
            if name == "pairs" and row["begin"] >= row["n"]:
                raise InputError(f"{path}.begin 应小于结束行号 n")
            if name == "handshake" and row["tag"] not in ("0A", "0B"):
                raise InputError(f"{path}.tag 应为 0A 或 0B")
            if name == "slow":
                if row["tag"] not in ("slow", "recover_start", "recover"):
                    raise InputError(f"{path}.tag 不是支持的恢复事件")
                if row["tag"] == "recover":
                    require(row, path, ("ok",))


def delta(a, b):
    return (dt(b["ts"]) - dt(a["ts"])).total_seconds()


def one(rows):
    return rows[0] if len(rows) == 1 else None


def ref(e):
    if not e:
        return None
    return {k: e[k] for k in ("ts", "src", "n", "id", "rec", "pid", "rc") if k in e}


def running_instances(w):
    # 129 缺少运行标识，只在同类任务的 100 和 129 能够唯一互认时配对。
    grouped = defaultdict(list)
    launches = defaultdict(list)
    for e in w:
        if e["id"] == 129:
            launches[e["kind"]].append(e)
        elif e.get("run") is not None:
            grouped[e["kind"], e["run"]].append(e)
    result = []
    for (kind, run), rows in grouped.items():
        ids = defaultdict(list)
        for e in rows:
            ids[e["id"]].append(e)
        parts = {i: one(group) for i, group in ids.items()}
        start = parts.get(100)
        candidate = None
        if start:
            candidate = one([e for e in launches[kind] if e["rec"] < start["rec"]
                             and 0 <= delta(e, start) <= 1])
            if candidate:
                matches = [s for s in w if s["kind"] == kind and s["id"] == 100
                           and candidate["rec"] < s["rec"] and 0 <= delta(candidate, s) <= 1]
                if len(matches) != 1:
                    candidate = None
        parts[129] = candidate
        result.append({"kind": kind, "run": run, "steps": parts})
    return result


def ordered(parts, ids):
    if not all(parts.get(i) for i in ids):
        return False
    seq = [parts[i] for i in ids]
    return all(a["rec"] < b["rec"] and delta(a, b) >= 0 for a, b in zip(seq, seq[1:]))


def elapsed_us(begin, finish):
    span = dt(finish["ts"]) - dt(begin["ts"])
    return span // timedelta(microseconds=1)


def qualify_us(duration_us, samples):
    return (duration_us >= MIN_MS * 1000 and samples > 0
            and samples * 1_000_000 >= MIN_RATE * duration_us)


def measure(begin, finish):
    duration_us = elapsed_us(begin, finish)
    count = finish.get("samples")
    if duration_us <= 0 or count is None:
        return None
    # 门槛使用精确时长。报告中的整数毫秒和近似速率只用于显示。
    qualified = qualify_us(duration_us, count)
    return {"begin": ref(begin), "finish": ref(finish), "generation": begin["gen"],
            "ms": round(duration_us / 1000), "samples": count,
            "approx_rate": round(count * 1_000_000 / duration_us), "qualified": qualified}


def archive_fields(row):
    # 历史行可能另带自由文本。只输出计算所需的字段。
    return {**ref(row), **{k: row[k] for k in ("tag", "begin", "ms", "samples", "rate", "ok")
                           if k in row}}


def archived_recovery(archive):
    """历史握手只有包序和行号，因此不能确认包对应的 PID。"""
    if not archive:
        return []
    starts = [e for e in archive["slow"] if e["tag"] == "slow"]
    results = []
    for i, start in enumerate(starts):
        bound = starts[i + 1]["n"] if i + 1 < len(starts) else float("inf")
        pid = start["pid"]

        def in_window(row):
            return start["n"] < row["n"] < bound and row["pid"] == pid

        matched = [r for r in archive["slow"] if in_window(r)]
        recovery = one([r for r in matched if r["tag"] == "recover" and r["ok"]])
        began = one([r for r in matched if r["tag"] == "recover_start"])
        chain = {
            "detected": archive_fields(start), "recovery_start": ref(began),
            "recovered": ref(recovery), "packet_pid_available": False,
            "same_pid_qualified": False, "ordered_packet_lines": False,
            "verified_packet_pid": False, "qualified": False, "first_other_pid": None,
        }
        results.append(chain)
        if not (recovery and began and began["n"] < recovery["n"] and start["ms"] >= MIN_MS
                and 0 < start["samples"] * 1000 < MIN_RATE * start["ms"]
                and all(start[k] == r[k] for r in (began, recovery) for k in ("ms", "samples", "rate"))):
            continue
        link = next((c for c in archive["connect"] if in_window(c)
                     and c["ok"] and c["n"] > recovery["n"]), None)
        if not link:
            continue
        chain["connect"] = ref(link)
        packets = [{"n": e["n"], "tag": e["tag"]} for e in archive["handshake"]
                   if recovery["n"] < e["n"] < link["n"]]
        chain["handshake_lines"] = packets
        chain["ordered_packet_lines"] = [e["tag"] for e in packets] == ["0A", "0B"]
        chain["first_later_pid"] = None
        chain["following"] = []
        for pair in archive["pairs"]:
            if not link["n"] < pair["begin"] < pair["n"] < bound:
                continue
            if elapsed_us(link, pair) < pair["ms"] * 1000:
                continue
            if chain["first_later_pid"] is None:
                chain["first_later_pid"] = pair["pid"]
                if pair["pid"] != pid:
                    chain["first_other_pid"] = ref(pair)
            if pair["pid"] != pid:
                break
            valid = qualify_us(pair["ms"] * 1000, pair["samples"])
            chain["following"].append({
                **archive_fields(pair), "qualified": valid,
                "approx_rate": round(pair["samples"] * 1000 / max(1, pair["ms"])),
            })
            if valid:
                chain["same_pid_qualified"] = True
                break
    return results


def streams(diag, win, line_numbers=None):
    """按进程、应用生命周期和系统边界分段，严格保留事件原始顺序。"""
    previous_time = None
    previous_line = {}
    current = []
    groups = []
    barriers = iter(sorted(dt(e["ts"]) for e in win
                           if e["kind"] == "system" and e["id"] in (12, 13)))
    barrier = next(barriers, None)
    last_src = None
    for index, row in enumerate(diag):
        path = f"diag[{index}]"
        if line_numbers is not None:
            path = f"第 {line_numbers[index]} 行 {path}"
        check_diag(row, path)
        t, pid, src, n = dt(row["ts"]), row["pid"], row["src"], row["n"]
        if previous_time and t < previous_time:
            raise InputError(f"{path}.ts 早于上一条诊断记录")
        if src != last_src and src in previous_line:
            raise InputError(f"{path}.src 回到了已经结束的来源")
        if n <= previous_line.get(src, 0):
            raise InputError(f"{path}.n 应在同一来源内严格递增")
        previous_line[src], previous_time, last_src = n, t, src
        while barrier is not None and t >= barrier:
            current = []
            barrier = next(barriers, None)
        if row["tag"] == "helper_stop":
            continue
        if not current or row["tag"] == "start" or pid != current[-1]["pid"]:
            current = []
            groups.append(current)
        current.append(row)
        if row["tag"] == "exit":
            current = []
    return groups


def fingerprint_match(slow, row):
    return all(row.get(k) is None or row[k] == slow.get(k) for k in ('ms','samples','rate'))


def slow_enough(s):
    ms, samples = s.get('ms') or 0, s.get('samples') or 0
    return (ms >= MIN_MS and 0 < samples * 1000 < MIN_RATE * ms and
            (s.get('rate') is None or 0 <= s['rate'] < MIN_RATE))


def audio(rows):
    out = dict(pid=rows[0]['pid'], start=ref(rows[0]) if rows[0]['tag']=='start' else None,
               last=ref(rows[-1]), restores=[], links=[], rejected=[], pairs=[], slow=[],
               unassigned_busy=[], broken_pairs=[])
    busy = defaultdict(list)
    endpoint = 'unknown'
    begin = request = a = b = link = slow = cycle = None
    closing = False
    for e in rows:
        k = e['tag']
        ok = e.get('ok') is True
        if k in ('exit_request','shutdown','exit'):
            closing = True
        if closing:
            continue
        if k in ('in_use','restore','interrupt','connect_request','connect','slow',
                 'recover_start','recover','begin','0A','0B') and begin:
            out['broken_pairs'].append({'begin':ref(begin),'broken_by':k,'at':ref(e)})
            begin = None
        if k in ('slow','recover_start','recover','connect_request'):
            request = a = b = link = None
            if cycle and cycle.get('connect'):
                cycle = slow = None
        # 0A 与 0B 之间的中断使本次握手失效，保留已建立的连接和待处理的请求。
        if k == 'interrupt':
            a = b = None
        if k == 'in_use':
            endpoint = 'busy'
            if e.get('attempt') is not None:
                busy[e['attempt']].append(e)
            else:
                out['unassigned_busy'].append(ref(e))
        elif k == 'restore':
            retries = busy.pop(e.get('attempt'), [])
            endpoint = 'ready' if ok else 'failed'
            out['restores'].append(dict(event=ref(e), ok=ok, attempt=e.get('attempt'),
                unavailable=e.get('unavailable'), open_failed=e.get('open_failed'),
                busy=[ref(r) for r in retries], code_8889000a=sum(
                    r.get('code_8889000a') is True for r in retries),
                busy_ms=round(1000*delta(retries[0],e)) if retries else None))
        elif k == 'slow':
            slow = e
            cycle = dict(detected=ref(e), low_rate=slow_enough(e), qualified=False,
                         same_pid_data=False, state='detected', following=[])
            out['slow'].append(cycle)
        elif k == 'recover_start':
            if not cycle or cycle['state'] != 'detected' or not fingerprint_match(slow,e):
                cycle = None
                continue
            cycle.update(started=ref(e), state='started')
        elif k == 'recover':
            if not (cycle and cycle['state']=='started' and cycle['low_rate'] and
                    fingerprint_match(slow,e) and ok):
                if cycle:
                    cycle.update(state='recovery_not_verified', recovery=ref(e))
                cycle = None
                continue
            cycle.update(state='recovered', recovery=ref(e))
        elif k == 'connect_request':
            request = e
        elif k == '0A':
            a, b = e, None
            link = None
        elif k == '0B':
            b = e if a and not b else None
            link = None
        elif k == 'connect':
            link = None
            if ok and request and a and b:
                link = dict(request=ref(request), tx=ref(a), rx=ref(b), connected=ref(e),
                            endpoint=endpoint, rejected=0, matched=0, qualified=0)
                out['links'].append(link)
                if cycle and cycle['state']=='recovered':
                    cycle.update(state='connected', connect=ref(e))
                else:
                    cycle = None
            elif cycle and cycle['state']=='connected':
                cycle = None
            request = a = b = None
        elif k == 'begin':
            if ok and type(e.get('gen')) is int and e['gen'] >= 0:
                begin = e
            elif not ok:
                if e.get('not_selected'):
                    endpoint = 'not_selected'
                if link:
                    link['rejected'] += 1
                out['rejected'].append(dict(event=ref(e), gen=e.get('gen'),
                    not_selected=bool(e.get('not_selected')), after_link=bool(link)))
        elif k == 'finish':
            pair = None
            if begin and ok and e.get('gen') == begin['gen']:
                pair = measure(begin,e)
            if pair is None:
                out['broken_pairs'].append(dict(begin=ref(begin),finish=ref(e)))
            else:
                pair.update(endpoint=endpoint, after_link=bool(link))
                out['pairs'].append(pair)
                if link:
                    link['matched'] += 1
                    link['qualified'] += int(pair['qualified'])
                if link and cycle and cycle.get('connect') == link['connected']:
                    cycle['following'].append(pair)
                    if pair['qualified']:
                        cycle['same_pid_data'] = True
                        if endpoint in ('busy','failed','not_selected'):
                            cycle.update(state='endpoint_conflict')
                        else:
                            cycle.update(state='submitted',qualified=True)
                            cycle = None
            begin = None
    out['unassigned_busy'].extend(ref(e) for items in busy.values() for e in items)
    out['endpoint_at_last_record'] = endpoint
    return out


def review_audio(groups, archive):
    instances = [audio(g) for g in groups]
    old = archived_recovery(archive)
    retries = [r for item in instances for r in item['restores']]
    pairs = [p for item in instances for p in item['pairs']]
    links = [l for item in instances for l in item['links']]
    cycles = [s for item in instances for s in item['slow']]
    rejects = [r for item in instances for r in item['rejected']]
    return dict(summary=dict(
        segments=len(instances), observed_starts=sum(i['start'] is not None for i in instances),
        versions=dict(Counter((g[0].get('version') or 'unknown') for g in groups if g[0]['tag']=='start')),
        archive_cycles=len(old), archive_same_pid_data=sum(r['same_pid_qualified'] for r in old),
        new_cycles=len(cycles), verified_cycles=sum(s['qualified'] for s in cycles),
        restore_failed=sum(not r['ok'] for r in retries),
        busy_retries=sum(len(r['busy']) for r in retries),
        code_8889000a=sum(r['code_8889000a'] for r in retries),
        unassigned_busy=sum(len(i['unassigned_busy']) for i in instances),
        endpoint_rejects=sum(r['not_selected'] for r in rejects),
        after_link_rejects=sum(r['after_link'] and r['not_selected'] for r in rejects),
        handshakes=len(links), links_with_failed_endpoint=sum(l['endpoint']=='failed' for l in links),
        complete_pairs=len(pairs), qualified_pairs=sum(p['qualified'] for p in pairs),
        last_qualified=next((p for p in reversed(pairs) if p['qualified']), None)),
        archive=old, instances=instances)


def main_status(start, request, ack, observations, boundaries):
    """只有应用自身的退出回执时，进程是否消失仍然未知。"""
    evidence = []
    if not start or not request:
        return 'unverified'
    for o in observations:
        if (o.get('role')!='main' or o.get('pid')!=start['pid']
                or o.get('start') != start['ts'] or o.get('complete') is not True):
            continue
        if not 0 <= delta(ack,o) <= 60:
            continue
        if any(dt(ack['ts']) < t <= dt(o['ts']) for t in boundaries):
            continue
        if o.get('id')==4689 and o.get('rec'):
            evidence.append('exit_4689')
        elif (o.get('kind')=='snapshot' and o.get('before') and o.get('seen_before') is True
              and dt(start['ts']) <= dt(o['before']) <= dt(request['ts'])
              and 0 <= (dt(request['ts'])-dt(o['before'])).total_seconds() <= 60 and
              delta(ack,o) > 0 and type(o.get('same_instance_alive')) is bool):
            evidence.append('still_present' if o['same_instance_alive'] else 'gone_in_snapshot')
    if len(set(evidence))>1 and 'still_present' in evidence:
        return 'conflict'
    if not evidence:
        return 'unverified'
    return 'exit_4689' if 'exit_4689' in evidence else evidence[0]


def review_exits(groups, diag, windows, observations):
    runs = running_instances(windows)
    stops = [e for e in diag if e['tag']=='helper_stop']
    logoffs = [e for e in windows if e['kind']=='system' and e['id']==7002]
    barriers = [dt(e['ts']) for e in windows if e['kind']=='system' and e['id'] in (12,13)]
    results = []
    for g in groups:
        if g[-1]['tag'] != 'exit':
            continue
        end = g[-1]
        start = g[0] if g[0]['tag']=='start' else None
        request = next((e for e in reversed(g) if e['tag']=='exit_request'),None)
        part = g[g.index(request)+1:] if request else []
        clean = one([r for r in part if r['tag']=='cleanup'])
        shutdown = one([r for r in part if r['tag']=='shutdown'])
        ack = bool(request and shutdown and shutdown.get('ok') and end.get('ok'))
        cleaned = bool(ack and clean and clean.get('ok') and part.index(clean)<part.index(shutdown))
        auth = next((r for r in reversed(g) if r['tag']=='auth'),None)
        helper = (auth or {}).get('helper')
        record = dict(start=ref(start), request=ref(request), cleanup=ref(clean), shutdown=ref(shutdown),
                      main_ack=ref(end), ack=ack, cleaned=cleaned, helper_pid=helper,
                      helper_auth=ref(auth), helper_stopped=False, independent_lock=False,
                      main_status=main_status(start,request,end,observations,barriers))
        results.append(record)
        helper_runs, lock_runs = [], []
        for run in runs:
            p = run['steps']
            if not ordered(p,[129,100,200,201,102]):
                continue
            if any(dt(p[129]['ts']) < t <= dt(p[201]['ts']) for t in barriers):
                continue
            if (run["kind"] == "helper" and helper not in (None, end["pid"])
                    and p[129].get("pid") == helper):
                if delta(p[129],auth)>=0 and delta(auth,p[201])>=0 and abs(delta(p[201],end))<=60:
                    helper_runs.append(run)
            if run['kind']=='lock' and ordered(p,[119,129,100,200,201,102]):
                if (p[129].get('pid') not in (None,helper,end['pid']) and delta(p[200],end)>0
                        and delta(end,p[201])>0):
                    lock_runs.append(run)
        h = one(helper_runs)
        if h:
            p = h['steps']
            signal = one([s for s in stops if s['pid']==helper and delta(auth,s)>=0 and
                          abs(delta(s,end))<=GAP and abs(delta(s,p[201]))<=GAP])
            record.update(helper_stop=ref(signal), helper_run=h['run'],
                          helper_task={str(i):ref(p[i]) for i in (129,100,200,201,102)},
                          helper_stopped=bool(signal and p[201].get('rc')==0),
                          helper_end_before_ack_s=round(delta(p[201],end),3))
        lock = one(lock_runs)
        if lock:
            p = lock['steps']
            logoff = one([s for s in logoffs if abs(delta(s,p[201]))<=60])
            record.update(independent_lock=True, lock_pid=p[129]['pid'], lock_run=lock['run'],
                          lock_task={str(i):ref(p[i]) for i in (119,129,100,200,201,102)},
                          lock_continued_s=round(delta(end,p[201]),3), logoff=ref(logoff),
                          logoff_delay_s=round(delta(p[201],logoff),3) if logoff else None)
        record['traced'] = cleaned and record['independent_lock'] and record['helper_stopped']
        record['os_termination'] = record['main_status'] in ('exit_4689','gone_in_snapshot')
        record['normal_exit_confirmed'] = bool(request and request.get('normal_user_exit') is True)
        record['verified'] = (record['traced'] and record['os_termination']
                              and record['normal_exit_confirmed'])
    summary = {key:sum(r[key] for r in results) for key in
               ('ack','cleaned','helper_stopped','independent_lock','traced',
                'os_termination','normal_exit_confirmed','verified')}
    summary['helper_nonzero'] = sum(
        r['helper_task']['201'].get('rc') not in (None,0) for r in results if 'helper_task' in r)
    return dict(summary=summary, exits=results)


def replay(data, *, line_numbers=None):
    """回放一个已解析的事件对象。无文件、设备或系统日志访问。"""
    if not isinstance(data, dict):
        raise InputError("输入应为含 diag、windows 数组的对象")
    diag = rows_in(data, "diag")
    windows = rows_in(data, "windows")
    observations = rows_in(data, "observations", optional=True)
    archive = data.get("archive")
    check_windows(windows)
    for i, row in enumerate(observations):
        check_row(row, f"observations[{i}]", ("ts", "pid", "role", "start", "complete"))
    check_archive(archive)
    groups = streams(diag, windows, line_numbers)
    return {
        "C16": review_audio(groups, archive),
        "C17": review_exits(groups, diag, windows, observations),
    }


def unique_object(items):
    obj = {}
    for key, value in items:
        if key in obj:
            raise InputError("JSON 对象含重复键")
        obj[key] = value
    return obj


def finite_number(value):
    number = float(value)
    if not math.isfinite(number):
        raise InputError("JSON 含非有限数值")
    return number


def decode_json(text, label="输入", line=None):
    where = f"第 {line} 行" if line is not None else label
    try:
        return json.loads(text, object_pairs_hook=unique_object,
                          parse_float=finite_number, parse_constant=finite_number)
    except json.JSONDecodeError as exc:
        row = line if line is not None else exc.lineno
        raise InputError(f"{label}第 {row} 行第 {exc.colno} 列 JSON 语法错误") from None
    except InputError as exc:
        raise InputError(f"{where} {exc}") from None
    except RecursionError:
        raise InputError(f"{where} JSON 嵌套过深") from None
    except ValueError:
        raise InputError(f"{where} JSON 数字超出可解析范围") from None


def read_utf8(source, label):
    try:
        raw = sys.stdin.buffer.read() if source == "-" else Path(source).read_bytes()
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        line = raw.count(b"\n", 0, exc.start) + 1
        raise InputError(f"{label}第 {line} 行不是有效的 UTF-8 文本") from None
    except FileNotFoundError:
        raise InputError(f"找不到{label}文件") from None
    except OSError:
        raise InputError(f"无法读取{label}，请检查路径和权限") from None


def load_events(text, jsonl):
    if not jsonl:
        return decode_json(text), None
    rows, lines = [], []
    for number, line in enumerate(text.split("\n"), 1):
        if not line.strip():
            continue
        rows.append(decode_json(line, line=number))
        lines.append(number)
    if not rows:
        raise InputError("JSONL 未包含诊断事件")
    return {"diag": rows, "windows": []}, lines


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source", metavar="INPUT", help="UTF-8 事件文件，- 表示标准输入")
    parser.add_argument("--jsonl", action="store_true", help="每行一条 diag 事件，忽略空行")
    parser.add_argument("--detail", action="store_true", help="输出完整报告，默认仅输出摘要")
    parser.add_argument("--verify", metavar="REPORT", help="与显式指定的同模式 JSON 报告比较")
    args = parser.parse_args(argv)
    if args.verify == "-":
        parser.error("--verify 需要报告文件路径")
    try:
        data, lines = load_events(read_utf8(args.source, "输入"), args.jsonl)
        report = replay(data, line_numbers=lines)
        if not args.detail:
            report = {key: value["summary"] for key, value in report.items()}
        if args.verify is not None:
            expected = decode_json(read_utf8(args.verify, "对照报告"), "对照报告")
            # 严格比较数字和布尔值，忽略键顺序与缩进。
            if json.dumps(report, sort_keys=True) != json.dumps(expected, sort_keys=True):
                print("与对照报告不一致，请核对事件和 --detail 选项。", file=sys.stderr)
                return 1
        print(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False))
        return 0
    except InputError as exc:
        print(f"回放中止，{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if not stream.isatty():
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    raise SystemExit(main())
