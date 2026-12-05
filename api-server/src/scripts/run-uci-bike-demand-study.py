#!/usr/bin/env python3
"""Frozen, one-year forward bike-demand study. No external packages or network calls."""
from __future__ import annotations
import csv, hashlib, json, math, os, random, subprocess, sys
from datetime import date, timedelta, datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve()
API_ROOT = HERE.parents[2]
REPO_ROOT = HERE.parents[3]
DOCS = API_ROOT / 'docs' / 'research' / 'real-world'
PROTOCOL_PATH = DOCS / 'uci-bike-demand-protocol.json'
FREEZE_PATH = DOCS / 'uci-bike-demand-freeze.json'
RECEIPT_PATH = DOCS / 'uci-bike-demand-freeze-receipt.json'
OUT_JSON = DOCS / 'uci-bike-demand-results.json'
OUT_CSV = DOCS / 'uci-bike-demand-predictions.csv'
REPO = 'Alexfer18/UCI-bike-sharing'
UPSTREAM_COMMIT = '5fdd3f8a281f464ffacb32100db77946491a1f74'
EXPECTED_BLOB = '7498062a459fff5db9254f5e1a100defa6a961b5'
SOURCE_FILES = {
    'src/scripts/run-uci-bike-demand-study.py': HERE,
    'src/scripts/verify-uci-bike-demand-study.py': HERE.with_name('verify-uci-bike-demand-study.py'),
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def fail(message: str) -> None:
    raise SystemExit(message)


def preflight() -> tuple[dict, dict, dict, Path]:
    protocol = json.loads(PROTOCOL_PATH.read_text())
    freeze = json.loads(FREEZE_PATH.read_text())
    if not RECEIPT_PATH.exists():
        fail('No GitHub-timestamped study freeze receipt; refusing to inspect/evaluate the final period.')
    receipt = json.loads(RECEIPT_PATH.read_text())
    if hashlib.sha256(PROTOCOL_PATH.read_bytes()).hexdigest() != freeze.get('protocolSha256'):
        fail('Study protocol SHA-256 differs from the freeze manifest.')
    if freeze.get('protocolId') != protocol.get('protocolId') or receipt.get('protocolSha256') != freeze.get('protocolSha256'):
        fail('Study protocol identity/hash differs from the freeze receipt.')
    digests = {name: sha256(path) for name, path in SOURCE_FILES.items()}
    if digests != freeze.get('codeSha256') or digests != protocol.get('sourceDigests') or digests != receipt.get('sourceDigests'):
        fail('Study code SHA-256 differs from the frozen protocol/receipt.')
    commit = receipt.get('freezeCommit', '')
    if len(commit) != 40 or any(c not in '0123456789abcdef' for c in commit):
        fail('Invalid freeze commit in external timestamp receipt.')
    expected_url = f'https://github.com/momenmaaly/wora-agent-os/commit/{commit}'
    try:
        timestamp = datetime.fromisoformat(str(receipt.get('githubCommitTimestamp', '')).replace('Z', '+00:00'))
    except ValueError:
        fail('Malformed GitHub commit timestamp.')
    if receipt.get('commitUrl') != expected_url or timestamp.tzinfo is None:
        fail('Malformed GitHub timestamp receipt.')
    try:
        subprocess.run(['git', '-C', str(REPO_ROOT), 'merge-base', '--is-ancestor', commit, 'HEAD'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        dirty = subprocess.check_output(['git', '-C', str(REPO_ROOT), 'status', '--porcelain'], text=True).strip()
    except (subprocess.CalledProcessError, FileNotFoundError) as exc:
        fail(f'Cannot validate published clean freeze commit: {exc}')
    if dirty:
        fail('Study requires a clean worktree after the timestamp receipt is committed.')
    data_arg = os.environ.get('WORA_BIKE_DATA_PATH')
    if not data_arg:
        fail('Set WORA_BIKE_DATA_PATH to the pinned public CSV downloaded from GitHub API.')
    data_path = Path(data_arg).expanduser().resolve()
    try:
        data_path.relative_to(REPO_ROOT)
    except ValueError:
        pass
    else:
        fail('Keep the unlicensed-mirror source CSV outside this repository; it is not redistributed.')
    if not data_path.is_file():
        fail(f'Pinned dataset is not present at {data_path}.')
    raw = data_path.read_bytes()
    if git_blob_sha1(raw) != EXPECTED_BLOB:
        fail('Dataset Git blob SHA-1 does not match the pinned upstream file.')
    if OUT_JSON.exists() or OUT_CSV.exists():
        fail('Study output already exists; refusing to overwrite a result.')
    return protocol, freeze, receipt, data_path


def parse_csv(path: Path) -> list[dict]:
    with path.open(newline='', encoding='utf-8-sig') as handle:
        rows = list(csv.DictReader(handle))
    required = {'instant','dteday','season','yr','mnth','holiday','weekday','workingday','weathersit','temp','atemp','hum','windspeed','casual','registered','cnt'}
    if not rows or not required.issubset(rows[0]):
        fail(f'Dataset missing declared columns: {sorted(required - set(rows[0] if rows else []))}')
    out = []
    for raw in rows:
        row = {
            'date': date.fromisoformat(raw['dteday']),
            'year_flag': int(raw['yr']), 'month': int(raw['mnth']), 'weekday': int(raw['weekday']),
            'holiday': int(raw['holiday']), 'workingday': int(raw['workingday']), 'season': int(raw['season']),
            'weathersit': int(raw['weathersit']), 'temp': float(raw['temp']), 'atemp': float(raw['atemp']),
            'hum': float(raw['hum']), 'windspeed': float(raw['windspeed']), 'casual': int(raw['casual']),
            'registered': int(raw['registered']), 'cnt': int(raw['cnt']),
        }
        if row['cnt'] != row['casual'] + row['registered']:
            fail(f'Data integrity failure: cnt differs from casual+registered on {row["date"]}.')
        out.append(row)
    out.sort(key=lambda r: r['date'])
    if len(out) != 731 or out[0]['date'] != date(2011,1,1) or out[-1]['date'] != date(2012,12,31):
        fail(f'Unexpected dataset coverage: {len(out)} rows, {out[0]["date"]} through {out[-1]["date"]}.')
    for left, right in zip(out, out[1:]):
        if right['date'] - left['date'] != timedelta(days=1):
            fail(f'Non-contiguous date sequence: {left["date"]}, {right["date"]}.')
    if sum(r['date'].year == 2011 for r in out) != 365 or sum(r['date'].year == 2012 for r in out) != 366:
        fail('Unexpected train/test year counts.')
    return out


BASE_NAMES = [*(f'weekday_{i}' for i in range(7)), 'month_sin','month_cos','holiday','workingday','lag7_log']
WEATHER_NAMES = ['prev_temp','prev_atemp','prev_hum','prev_windspeed',*(f'prev_weathersit_{i}' for i in range(1,5))]


def features(rows: list[dict], i: int, weather: bool) -> list[float]:
    row, prev, lag = rows[i], rows[i-1], rows[i-7]
    vals = [float(row['weekday'] == d) for d in range(7)]
    angle = 2 * math.pi * (row['month'] - 1) / 12
    vals += [math.sin(angle), math.cos(angle), float(row['holiday']), float(row['workingday']), math.log1p(lag['cnt'])]
    if weather:
        vals += [prev['temp'], prev['atemp'], prev['hum'], prev['windspeed']]
        vals += [float(prev['weathersit'] == k) for k in range(1,5)]
    return vals


def solve(a: list[list[float]], b: list[float]) -> list[float]:
    n=len(b); m=[row[:] + [b[i]] for i,row in enumerate(a)]
    for col in range(n):
        pivot=max(range(col,n), key=lambda r: abs(m[r][col]))
        if abs(m[pivot][col]) < 1e-12: fail('Singular ridge system; frozen solver aborted.')
        m[col],m[pivot]=m[pivot],m[col]
        divisor=m[col][col]
        for j in range(col,n+1): m[col][j]/=divisor
        for r in range(n):
            if r==col: continue
            factor=m[r][col]
            for j in range(col,n+1): m[r][j]-=factor*m[col][j]
    return [m[i][n] for i in range(n)]


def fit_ridge(xrows: list[list[float]], ys: list[int], alpha: float) -> dict:
    p=len(xrows[0]); means=[sum(x[j] for x in xrows)/len(xrows) for j in range(p)]
    scales=[]
    for j in range(p):
        var=sum((x[j]-means[j])**2 for x in xrows)/len(xrows)
        scales.append(math.sqrt(var) if var>1e-16 else 1.0)
    design=[[1.0]+[(x[j]-means[j])/scales[j] for j in range(p)] for x in xrows]
    gram=[[0.0]*(p+1) for _ in range(p+1)]; rhs=[0.0]*(p+1)
    for x,y in zip(design,ys):
        target=math.log1p(y)
        for a in range(p+1):
            rhs[a]+=x[a]*target
            for b in range(p+1): gram[a][b]+=x[a]*x[b]
    for j in range(1,p+1): gram[j][j]+=alpha
    return {'means':means,'scales':scales,'weights':solve(gram,rhs),'alpha':alpha}


def predict(model: dict, x: list[float]) -> float:
    z=model['weights'][0]+sum(model['weights'][j+1]*(x[j]-model['means'][j])/model['scales'][j] for j in range(len(x)))
    return max(0.0, math.expm1(min(z, 30.0)))


def mae(actual: list[float], predicted: list[float]) -> float:
    return sum(abs(a-p) for a,p in zip(actual,predicted))/len(actual)


def rmse(actual: list[float], predicted: list[float]) -> float:
    return math.sqrt(sum((a-p)**2 for a,p in zip(actual,predicted))/len(actual))


def block_bootstrap(diffs: list[float], block: int, reps: int, seed: int) -> dict:
    rng=random.Random(seed); n=len(diffs); starts=list(range(n-block+1)); draws=[]
    blocks=math.ceil(n/block)
    for _ in range(reps):
        sample=[]
        for _b in range(blocks):
            start=rng.choice(starts); sample.extend(diffs[start:start+block])
        sample=sample[:n]; draws.append(sum(sample)/n)
    draws.sort()
    return {'lower':draws[int(.025*(reps-1))],'upper':draws[int(.975*(reps-1))],'replicates':reps,'blockLengthDays':block,'seed':seed}


def main() -> None:
    protocol,freeze,receipt,data_path=preflight()
    raw=data_path.read_bytes(); rows=parse_csv(data_path)
    year2011=[i for i,r in enumerate(rows) if r['date'].year==2011]
    test_idx=[i for i,r in enumerate(rows) if r['date'].year==2012]
    inner_train=[i for i in year2011 if rows[i]['date']<=date(2011,9,30) and i>=7]
    validation=[i for i in year2011 if rows[i]['date']>=date(2011,10,1)]
    if not inner_train or len(validation)!=92 or len(test_idx)!=366: fail('Predeclared train/validation/test partition mismatch.')
    alpha_grid=[.01,.1,1.0,10.0,100.0]
    selected={}; validation_reports={}
    for weather in (False,True):
        xtrain=[features(rows,i,weather) for i in inner_train]; ytrain=[rows[i]['cnt'] for i in inner_train]
        xval=[features(rows,i,weather) for i in validation]; yval=[rows[i]['cnt'] for i in validation]
        trials=[]
        for alpha in alpha_grid:
            model=fit_ridge(xtrain,ytrain,alpha); preds=[predict(model,x) for x in xval]
            trials.append({'alpha':alpha,'validationMae':mae(yval,preds)})
        trials.sort(key=lambda x:(x['validationMae'],x['alpha']))
        chosen=trials[0]['alpha']; selected['weather' if weather else 'calendar']=chosen; validation_reports['weather' if weather else 'calendar']=trials
    train_final=[i for i in year2011 if i>=7]; yfinal=[rows[i]['cnt'] for i in train_final]
    models={}
    for weather,key in ((False,'calendar'),(True,'weather')):
        models[key]=fit_ridge([features(rows,i,weather) for i in train_final],yfinal,selected[key])
    train_mean=sum(yfinal)/len(yfinal)
    groups={}
    for i in year2011:
        r=rows[i]; groups.setdefault((r['month'],r['weekday']),[]).append(r['cnt'])
    grand=sum(rows[i]['cnt'] for i in year2011)/len(year2011)
    actual=[]; preds={'lag7':[],'monthWeekday':[],'calendarRidge':[],'weatherRidge':[]}; output=[]
    for i in test_idx:
        r=rows[i]; y=r['cnt']; x0=features(rows,i,False); x1=features(rows,i,True)
        p_lag=float(rows[i-7]['cnt']); p_cell=sum(groups.get((r['month'],r['weekday']),[grand]))/len(groups.get((r['month'],r['weekday']),[grand]))
        p_calendar=predict(models['calendar'],x0); p_weather=predict(models['weather'],x1)
        actual.append(float(y)); preds['lag7'].append(p_lag); preds['monthWeekday'].append(p_cell); preds['calendarRidge'].append(p_calendar); preds['weatherRidge'].append(p_weather)
        output.append({'date':r['date'].isoformat(),'actual':y,'lag7_source_date':rows[i-7]['date'].isoformat(),'weather_source_date':rows[i-1]['date'].isoformat(),'lag7':p_lag,'month_weekday_climatology':p_cell,'calendar_ridge':p_calendar,'weather_ridge':p_weather})
    diffs=[abs(y-preds['calendarRidge'][i])-abs(y-preds['weatherRidge'][i]) for i,y in enumerate(actual)]
    ci=block_bootstrap(diffs,14,3000,424242)
    relative=(mae(actual,preds['calendarRidge'])-mae(actual,preds['weatherRidge']))/mae(actual,preds['calendarRidge'])
    metrics={k:{'mae':mae(actual,v),'rmse':rmse(actual,v)} for k,v in preds.items()}
    accepted=(relative>=.05 and ci['lower']>0 and metrics['weatherRidge']['mae']<metrics['lag7']['mae'] and metrics['weatherRidge']['mae']<metrics['monthWeekday']['mae'])
    code_digests={name:sha256(path) for name,path in SOURCE_FILES.items()}
    result={
      'protocolId':protocol['protocolId'],'protocolSha256':freeze['protocolSha256'],'freezeCommit':receipt['freezeCommit'],'freezeTimestamp':receipt['githubCommitTimestamp'],
      'sourceDigests':code_digests,'dataset':{'repository':REPO,'commit':UPSTREAM_COMMIT,'path':'UCI_BikeSharing_day.csv','gitBlobSha1':git_blob_sha1(raw),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'rows':len(rows),'trainRows':len(year2011),'validationRows':len(validation),'testRows':len(test_idx),'trainStart':rows[0]['date'].isoformat(),'trainEnd':rows[364]['date'].isoformat(),'testStart':rows[test_idx[0]]['date'].isoformat(),'testEnd':rows[test_idx[-1]]['date'].isoformat()},
      'modelSelection':{'validationDateRange':['2011-10-01','2011-12-31'],'innerTrainingEnds':'2011-09-30','alphaGrid':alpha_grid,'selectedAlpha':selected,'validationMaeByAlpha':validation_reports,'finalFit':'all eligible 2011 dates; scalers fitted on 2011 only'},
      'metrics2012':metrics,'primary':{'calendarRidgeMae':metrics['calendarRidge']['mae'],'weatherRidgeMae':metrics['weatherRidge']['mae'],'relativeMaeReduction':relative,'meanAbsoluteErrorReduction':sum(diffs)/len(diffs),'movingBlockBootstrap95Pct':ci},
      'criteria':protocol['criteria'],'checks':[
        {'id':'relative-weather-mae','passed':relative>=.05,'evidence':f'relative MAE reduction={relative:.6f}; required >=0.05'},
        {'id':'paired-block-bootstrap','passed':ci['lower']>0,'evidence':f'14-day block bootstrap 95% CI for MAE reduction=[{ci["lower"]:.6f},{ci["upper"]:.6f}]'},
        {'id':'beats-lag7','passed':metrics['weatherRidge']['mae']<metrics['lag7']['mae'],'evidence':f'weather MAE={metrics["weatherRidge"]["mae"]:.6f}; lag7 MAE={metrics["lag7"]["mae"]:.6f}'},
        {'id':'beats-month-weekday-climatology','passed':metrics['weatherRidge']['mae']<metrics['monthWeekday']['mae'],'evidence':f'weather MAE={metrics["weatherRidge"]["mae"]:.6f}; climatology MAE={metrics["monthWeekday"]["mae"]:.6f}'},
        {'id':'complete-2012-and-no-lookahead','passed':len(output)==366 and all(date.fromisoformat(x['weather_source_date'])==date.fromisoformat(x['date'])-timedelta(days=1) and date.fromisoformat(x['lag7_source_date'])==date.fromisoformat(x['date'])-timedelta(days=7) for x in output),'evidence':'366 consecutive target days; only prior-day weather and t-7 demand used'},
      ],'accepted':accepted,'interpretationLimit':protocol['criteria']['interpretationLimit'],'createdAt':datetime.now(timezone.utc).isoformat()
    }
    with OUT_CSV.open('x',newline='',encoding='utf-8') as f:
        writer=csv.DictWriter(f,fieldnames=list(output[0]));writer.writeheader();writer.writerows(output)
    with OUT_JSON.open('x',encoding='utf-8') as f: json.dump(result,f,indent=2,sort_keys=True);f.write('\n')
    for check in result['checks']: print(f"[{ 'PASS' if check['passed'] else 'FAIL' }] {check['id']}: {check['evidence']}")
    print(f"2012 weather MAE {metrics['weatherRidge']['mae']:.3f} vs calendar+lag7 {metrics['calendarRidge']['mae']:.3f}; relative reduction {relative:.2%}; ACCEPTED={accepted}; wrote {OUT_JSON} and {OUT_CSV}")
    if not accepted: sys.exit(1)

if __name__=='__main__': main()
