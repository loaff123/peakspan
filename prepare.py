"""Validate the original UCI 851 CSV, then extract local interval ends and integer Wh."""
import csv
import hashlib
import io
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
import sys

ORIGINAL='9b1cee6f9cb9cd9df2b95814ca90a9a2ff15b7f5f1fba0fae3c643e82072eacc'

def extract(raw):
    if hashlib.sha256(raw).hexdigest()!=ORIGINAL:
        raise ValueError('UCI CSV changed. Review the source before reusing the extraction rules.')
    data=csv.DictReader(io.StringIO(raw.decode('utf-8-sig')))
    origin=datetime(2018,1,1)
    result=['end,wh']
    total=0
    for i,row in enumerate(data):
        end=origin+timedelta(minutes=15*(i+1))
        label=(end-timedelta(days=1)) if i%96==95 else end
        if datetime.strptime(row['date'],'%d/%m/%Y %H:%M')!=label:
            raise ValueError(f'unexpected timestamp on reading {i+1}')
        if int(row['NSM'])!=(i+1)*900%86400:
            raise ValueError(f'unexpected seconds field on reading {i+1}')
        wh=1000*Decimal(row['Usage_kWh'])
        if wh<0 or wh!=int(wh):
            raise ValueError(f'invalid Wh on reading {i+1}')
        total+=int(wh)
        result.append(f'{end.isoformat(timespec="minutes")},{int(wh)}')
    if len(result)!=35041 or total!=959636710:
        raise ValueError('unexpected length or total')
    return ('\n'.join(result)+'\n').encode('ascii')

if __name__=='__main__':
    output=extract(Path(sys.argv[1]).read_bytes())
    with Path(sys.argv[2]).open('xb') as f:
        f.write(output)
    print(len(output),'bytes',hashlib.sha256(output).hexdigest())
