import { NextResponse } from 'next/server';

const DAFTAR_KOIN = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT',
  'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT',
  'DOTUSDT', 'NEARUSDT', 'SUIUSDT', 'APTUSDT',
  'BNBUSDT', 'ATOMUSDT', 'ARBUSDT', 'OPUSDT'
];

const INTERVAL_VALID = {
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d'
};

function hitungEMA(dataHarga, periode) {
  if (dataHarga.length === 0) return 0;
  const k = 2 / (periode + 1);
  let ema = dataHarga[0];
  for (let i = 1; i < dataHarga.length; i++) {
    ema = dataHarga[i] * k + ema * (1 - k);
  }
  return ema;
}

function hitungRSI(dataHarga, periode = 14) {
  if (dataHarga.length <= periode) return 50;

  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i <= periode; i++) {
    const diff = dataHarga[i] - dataHarga[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= periode;
  avgLoss /= periode;

  for (let i = periode + 1; i < dataHarga.length; i++) {
    const diff = dataHarga[i] - dataHarga[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (periode - 1) + gain) / periode;
    avgLoss = (avgLoss * (periode - 1) + loss) / periode;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const tfParam = searchParams.get('tf') || '15m';
    const interval = INTERVAL_VALID[tfParam] || '15m';

    const hasilPindai = await Promise.all(
      DAFTAR_KOIN.map(async (simbol) => {
        const host = ['data-api', 'binance', 'vision'].join('.');
        const endpoint = new URL('/api/v3/klines', 'https://' + host);
        endpoint.searchParams.set('symbol', simbol);
        endpoint.searchParams.set('interval', interval);
        endpoint.searchParams.set('limit', '100');

        const res = await fetch(endpoint.toString(), { cache: 'no-store' });
        const lilin = await res.json();

        if (!Array.isArray(lilin) || lilin.length === 0) {
          return null;
        }

        const hargaClose = lilin.map((item) => parseFloat(item[4]));
        const volumeList = lilin.map((item) => parseFloat(item[5]));

        const hargaTerakhir = hargaClose[hargaClose.length - 1];
        const hargaSebelumnya = hargaClose[hargaClose.length - 2];
        const perubahanPersen = ((hargaTerakhir - hargaSebelumnya) / hargaSebelumnya) * 100;

        const rsi = hitungRSI(hargaClose, 14);
        const ema20 = hitungEMA(hargaClose, 20);
        const ema50 = hitungEMA(hargaClose, 50);

        const volTerakhir = volumeList[volumeList.length - 1];
        const rataVol20 = volumeList.slice(-21, -1).reduce((a, b) => a + b, 0) / 20;
        const rasioVolume = rataVol20 > 0 ? (volTerakhir / rataVol20) : 1;

        let sinyal = 'NETRAL';
        let alasan = 'Konsolidasi / Belum ada konfirmasi';
        let skorPeluang = 0;

        const isBullishTrend = hargaTerakhir > ema20 && ema20 > ema50;
        const isBearishTrend = hargaTerakhir < ema20 && ema20 < ema50;

        if (rsi <= 32) {
          sinyal = 'NAIK';
          skorPeluang = Math.round((35 - rsi) * 2 + 60);
          alasan = `RSI Jenuh Jual (${rsi.toFixed(1)}) - Potensi Rebound`;
        } else if (isBullishTrend && rsi > 45 && rsi < 68) {
          sinyal = 'NAIK';
          skorPeluang = Math.round(55 + (rasioVolume > 1.5 ? 20 : 0));
          alasan = `Uptrend (Harga > EMA20 > EMA50)${rasioVolume > 1.5 ? ' + Lonjakan Volume' : ''}`;
        } else if (rsi >= 68) {
          sinyal = 'TURUN';
          skorPeluang = Math.round((rsi - 65) * 2 + 60);
          alasan = `RSI Jenuh Beli (${rsi.toFixed(1)}) - Rawan Koreksi`;
        } else if (isBearishTrend && rsi < 55 && rsi > 32) {
          sinyal = 'TURUN';
          skorPeluang = Math.round(55 + (rasioVolume > 1.5 ? 20 : 0));
          alasan = `Downtrend (Harga < EMA20 < EMA50)${rasioVolume > 1.5 ? ' + Tekanan Jual' : ''}`;
        }

        return {
          simbol,
          pair: simbol.replace('USDT', '/USDT'),
          harga: hargaTerakhir,
          perubahanLilinPersen: Number(perubahanPersen.toFixed(2)),
          indikator: {
            rsi: Number(rsi.toFixed(2)),
            ema20: Number(ema20.toFixed(4)),
            ema50: Number(ema50.toFixed(4)),
            rasioVolume: Number(rasioVolume.toFixed(2))
          },
          sinyal,
          skorPeluang,
          alasan
        };
      })
    );

    const dataValid = hasilPindai.filter(Boolean);

    const peluangNaik = dataValid
      .filter((item) => item.sinyal === 'NAIK')
      .sort((a, b) => b.skorPeluang - a.skorPeluang);

    const peluangTurun = dataValid
      .filter((item) => item.sinyal === 'TURUN')
      .sort((a, b) => b.skorPeluang - a.skorPeluang);

    const netral = dataValid.filter((item) => item.sinyal === 'NETRAL');

    return NextResponse.json({
      status: 'success',
      timeframe: tfParam,
      timestamp: new Date().toISOString(),
      ringkasan: {
        totalDipindai: dataValid.length,
        jumlahNaik: peluangNaik.length,
        jumlahTurun: peluangTurun.length,
        jumlahNetral: netral.length
      },
      data: {
        peluangNaik,
        peluangTurun,
        netral
      }
    });
  } catch (error) {
    return NextResponse.json(
      { status: 'error', message: error.message || 'Gagal mengambil data pasar' },
      { status: 500 }
    );
  }
}
