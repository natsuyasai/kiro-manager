#!/usr/bin/env python3
"""TLCの反例を、操作と変わった所だけにして表示する。 使い方: trace.py ログ"""
import re,sys
s=open(sys.argv[1]).read()
s=s[s.find('The behavior up to this point'):]
prev={}
def clean(t):
    t=re.sub(r'\[(\w+) \|-> \[tag \|-> "UNIT"\]\]',r'\1',t)
    return re.sub(r'\s+',' ',t).strip()
def flat(v):
    """<< [..], [..] >> を番号ごとの項目に分ける"""
    out={}
    m=re.match(r'^<<(.*)>>$',v)
    recs=re.findall(r'\[ ?((?:\w+ \|-> [^\[\]]*?)+) ?\]',v)
    if m and recs:
        for i,r in enumerate(recs,1):
            for k,x in re.findall(r'(\w+) \|-> (.*?)(?=, \w+ \|->|$)',r): out[f'{i}.{k}']=x
    elif re.match(r'^\[.*\]$',v):
        for k,x in re.findall(r'(\w+) \|-> (.*?)(?=, \w+ \|->|$)',v[1:-1]): out[k]=x
    else: out['']=v
    return out
for m in re.finditer(r'State (\d+): <(.*?)>\n(.*?)(?=\nState \d+:|\n\d+ states|\Z)',s,re.S):
    n,act,body=m.groups()
    act=re.sub(r' line .*','',act); act=re.sub(r'^\w+?_(now|before)\w*?_(?=[a-zA-Z]+(\(|$))','',act)
    act=re.sub(r'^.*_(?=[A-Za-z]+(\(|$))','',act)
    cur={}
    for part in re.split(r'(?:^|\n)/\\ ',body):
        if ' = ' not in part: continue
        k,v=part.split(' = ',1); k=k.split('_')[-1]
        for f,x in flat(clean(v)).items(): cur[f'{k}.{f}' if f else k]=x
    ch={k:v for k,v in cur.items() if prev.get(k)!=v}
    if n=='1': print('初め:',', '.join(f'{k}={v}' for k,v in cur.items() if re.search(r'(kind|git|job|free|trust)$',k)))
    else: print(f'{int(n)-1:>2}. {act:<18}',', '.join(f'{k}={v}' for k,v in ch.items()))
    prev=cur
