#!/usr/bin/env python3
"""Independent saved-prediction verifier. Does not import the study runner or model code."""
import csv, hashlib, json, math, os, random, sys
from datetime import date, timedelta
from pathlib import Path

HERE=Path(__file__).resolve(); API_ROOT=HERE.parents[2]; REPO_ROOT=HERE.parents[3]
DOCS=API_ROOT/'docs'/'research'/'real-world'
PROTOCOL=DOCS/'uci-bike-demand-protocol.json'; FREEZE=DOCS/'uci-bike-demand-freeze.json'; RECEIPT=DOCS/'uci-bike-demand-freeze-receipt.json'
RESULT=DOCS/'uci-bike-demand-results.json'; PRED=DOCS/'uci-bike-demand-predictions.csv'
SOURCE={'src/scripts/run-uci-bike-demand-study.py':HERE.with_name('run-uci-bike-demand-study.py'),'src/scripts/verify-uci-bike-demand-study.py':HERE}
errors=[]
def check(ok,msg):
    if not ok: errors.append(msg)
def close(a,b,tol=1e-8):
    return math.isfinite(float(a)) and math.isfinite(float(b)) and abs(float(a)-float(b))<=tol
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def blob(data): return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def avg(xs): return sum(xs)/len(xs) if xs else 0.0
def mae(ys,ps): return avg([abs(y-p) for y,p in zip(ys,ps)])
def rmse(ys,ps): return math.sqrt(avg([(y-p)**2 for y,p in zip(ys,ps)]))
def bootstrap(diffs,block=14,reps=3000,seed=424242):
    rng=random.Random(seed); n=len(diffs); starts=range(n-block+1); values=[]
    for _ in range(reps):
        sample=[]
        while len(sample)<n:
            start=rng.choice(starts);sample.extend(diffs[start:start+block])
        values.append(avg(sample[:n]))
    values.sort()
    return {'lower':values[int(.025*(reps-1))],'upper':values[int(.975*(reps-1))],'replicates':reps,'blockLengthDays':block,'seed':seed}

protocol=json.loads(PROTOCOL.read_text());freeze=json.loads(FREEZE.read_text());receipt=json.loads(RECEIPT.read_text());result=json.loads(RESULT.read_text())
check(sha(PROTOCOL)==freeze.get('protocolSha256'),'protocol SHA-256 does not match freeze')
check(result.get('protocolId')==protocol.get('protocolId') and result.get('protocolSha256')==freeze.get('protocolSha256'),'result protocol identity mismatch')
check(result.get('freezeCommit')==receipt.get('freezeCommit') and result.get('freezeTimestamp')==receipt.get('githubCommitTimestamp'),'result freeze receipt mismatch')
for name,path in SOURCE.items():
    digest=sha(path)
    check(protocol.get('sourceDigests',{}).get(name)==digest and freeze.get('codeSha256',{}).get(name)==digest and receipt.get('sourceDigests',{}).get(name)==digest,f'source fingerprint mismatch: {name}')
check(result.get('criteria')==protocol.get('criteria'),'result criteria differ from protocol')
data_arg=os.environ.get('WORA_BIKE_DATA_PATH','')
if not data_arg or not Path(data_arg).is_file():
    errors.append('Set WORA_BIKE_DATA_PATH to the exact pinned input CSV for data-hash verification.')
    raw=b''
else: raw=Path(data_arg).read_bytes()
check(bool(raw) and blob(raw)=='7498062a459fff5db9254f5e1a100defa6a961b5','input dataset Git blob id mismatch')
check(result.get('dataset',{}).get('gitBlobSha1')==blob(raw),'saved dataset blob fingerprint mismatch')
check(result.get('dataset',{}).get('sha256')==hashlib.sha256(raw).hexdigest(),'saved dataset SHA-256 mismatch')
check(result.get('dataset',{}).get('commit')=='5fdd3f8a281f464ffacb32100db77946491a1f74' and result.get('dataset',{}).get('path')=='UCI_BikeSharing_day.csv','dataset source commit/path mismatch')
source_counts={}
if raw:
    with Path(data_arg).open(newline='',encoding='utf-8-sig') as f:
        for item in csv.DictReader(f): source_counts[item['dteday']]=int(item['cnt'])
with PRED.open(newline='',encoding='utf-8') as f: rows=list(csv.DictReader(f))
check(len(rows)==366,'prediction artifact must contain exactly 366 rows')
expected=[date(2012,1,1)+timedelta(days=i) for i in range(366)]
actual_dates=[]
for i,row in enumerate(rows):
    try:
        d=date.fromisoformat(row['date']); actual_dates.append(d)
        check(d==expected[i],f'held-out date/order mismatch at row {i}')
        check(date.fromisoformat(row['weather_source_date'])==d-timedelta(days=1),f'weather lookahead/source-date violation at {d}')
        check(date.fromisoformat(row['lag7_source_date'])==d-timedelta(days=7),f'lag-7 source-date violation at {d}')
        check(close(float(row['actual']),source_counts.get(d.isoformat(),float('nan'))),f'actual target does not match pinned source data at {d}')
        lagdate=(d-timedelta(days=7)).isoformat()
        check(close(float(row['lag7']),source_counts.get(lagdate,float('nan'))),f'lag-7 baseline does not match observed source count at {d}')
    except (KeyError,ValueError,IndexError): errors.append(f'invalid prediction row/date at row {i}')
try:
    ys=[float(r['actual']) for r in rows]
    predictions={
      'lag7':[float(r['lag7']) for r in rows],
      'monthWeekday':[float(r['month_weekday_climatology']) for r in rows],
      'calendarRidge':[float(r['calendar_ridge']) for r in rows],
      'weatherRidge':[float(r['weather_ridge']) for r in rows],
    }
    diffs=[abs(y-predictions['calendarRidge'][i])-abs(y-predictions['weatherRidge'][i]) for i,y in enumerate(ys)]
    ci=bootstrap(diffs)
    metrics={k:{'mae':mae(ys,p), 'rmse':rmse(ys,p)} for k,p in predictions.items()}
    rel=(metrics['calendarRidge']['mae']-metrics['weatherRidge']['mae'])/metrics['calendarRidge']['mae']
    checks={
      'relative-weather-mae':rel>=.05,
      'paired-block-bootstrap':ci['lower']>0,
      'beats-lag7':metrics['weatherRidge']['mae']<metrics['lag7']['mae'],
      'beats-month-weekday-climatology':metrics['weatherRidge']['mae']<metrics['monthWeekday']['mae'],
      'complete-2012-and-no-lookahead':len(rows)==366 and actual_dates==expected,
    }
    check(all(close(metrics[k][m],result['metrics2012'][k][m]) for k in metrics for m in ('mae','rmse')),'saved metric summary differs from independent recomputation')
    check(close(rel,result['primary']['relativeMaeReduction']),'relative MAE reduction mismatch')
    check(close(avg(diffs),result['primary']['meanAbsoluteErrorReduction']),'paired absolute-error reduction mismatch')
    for k in ('lower','upper'):
        check(close(ci[k],result['primary']['movingBlockBootstrap95Pct'][k]),f'bootstrap {k} bound mismatch')
    saved_checks={x['id']:x['passed'] for x in result.get('checks',[])}
    check(saved_checks==checks,'saved check decisions differ from independent checks')
    accepted=all(checks.values())
    check(result.get('accepted')==accepted,'saved verdict differs from independent checks')
except (KeyError,ValueError,ZeroDivisionError,TypeError) as exc:
    errors.append(f'could not independently recompute study metrics: {exc}')
if errors:
    print('INDEPENDENT VERIFICATION FAILED')
    for e in errors: print('- '+e)
    sys.exit(1)
print(f"INDEPENDENT VERIFICATION PASSED · 366 sequential 2012 rows · weather MAE {metrics['weatherRidge']['mae']:.3f} vs calendar+lag-7 {metrics['calendarRidge']['mae']:.3f} ({rel:.2%} reduction) · block-bootstrap CI [{ci['lower']:.3f},{ci['upper']:.3f}] · all baselines, date provenance, data/source fingerprints and frozen criteria verified · ACCEPTED={result['accepted']}")
