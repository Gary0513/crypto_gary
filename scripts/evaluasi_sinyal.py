"""
Evaluasi sinyal yang sudah tersimpan di sinyal_ai_scalping.

Untuk tiap sinyal, ambil candle 5m sesudah sinyal dibuat, lalu cek mana yang kena
duluan: TP atau SL. Aturan konservatif:
  - Kalau TP dan SL kena di candle yang sama, dihitung SL.
  - Gap (open sudah melewati level) diisi di harga open, bukan di level.
  - Sampai MAX_CANDLE_TUNGGU candle tidak kena: TIMEOUT, keluar di close terakhir.
  - Sinyal yang belum punya cukup candle: BELUM_SELESAI, tidak ikut statistik.

Asumsi: dibuat_pada tersimpan dalam UTC (default CURRENT_TIMESTAMP di Neon).

Pemakaian:
  python evaluasi_sinyal.py                 # 7 hari terakhir
  python evaluasi_sinyal.py --hari 30 --csv hasil.csv
  python evaluasi_sinyal.py --selftest      # uji logika tanpa koneksi
"""
import os
import math
import argparse
import warnings

import pandas as pd
import psycopg2
import ccxt
from dotenv import load_dotenv

load_dotenv('.env.local')
warnings.filterwarnings("ignore", message=".*pandas only supports SQLAlchemy.*")

DATABASE_URL = os.getenv("DATABASE_URL")
FEE_ROUNDTRIP_PERSEN = float(os.getenv("FEE_ROUNDTRIP_PERSEN", "0.20"))
MAX_CANDLE_TUNGGU = 12          # 12 x 5m = 1 jam
TF_MS = 5 * 60 * 1000

exchange = ccxt.bybit({'enableRateLimit': True, 'options': {'defaultType': 'spot'}})


# ---------- Logika inti (tanpa I/O, bisa diuji) ----------
def cek_hasil(candles, arah, entry, tp, sl):
    """candles: list [ts, open, high, low, close, volume] yang dimulai sesudah sinyal.
    Return (hasil, harga_keluar, jumlah_candle_dipakai)."""
    if not candles:
        return "BELUM_ADA_DATA", None, 0

    window = candles[:MAX_CANDLE_TUNGGU]
    for i, (_, o, h, l, c, _) in enumerate(window, start=1):
        if arah == "LONG":
            kena_sl, kena_tp = l <= sl, h >= tp
            if kena_sl:
                return "SL", min(sl, o), i          # gap ke bawah -> isi di open
            if kena_tp:
                return "TP", max(tp, o), i          # gap ke atas -> isi di open
        else:  # SHORT
            kena_sl, kena_tp = h >= sl, l <= tp
            if kena_sl:
                return "SL", max(sl, o), i
            if kena_tp:
                return "TP", min(tp, o), i

    jumlah = len(window)
    if jumlah < MAX_CANDLE_TUNGGU:
        return "BELUM_SELESAI", None, jumlah
    return "TIMEOUT", window[-1][4], jumlah


def hitung_pnl(arah, entry, keluar):
    """Return (gross %, net % setelah fee round-trip)."""
    gross = (keluar - entry) / entry * 100
    if arah == "SHORT":
        gross = -gross
    return gross, gross - FEE_ROUNDTRIP_PERSEN


def ke_ms_utc(ts):
    t = pd.Timestamp(ts)
    if t.tzinfo is None:
        t = t.tz_localize("UTC")
    return int(t.timestamp() * 1000)


def ceil_ke_tf(ms):
    return math.ceil(ms / TF_MS) * TF_MS


# ---------- I/O ----------
def ambil_sinyal(hari):
    conn = psycopg2.connect(DATABASE_URL)
    try:
        return pd.read_sql(
            """SELECT id, simbol, jalur, rekomendasi, harga_entry, take_profit, stop_loss, dibuat_pada
               FROM sinyal_ai_scalping
               WHERE dibuat_pada > NOW() - make_interval(days => %s)
               ORDER BY dibuat_pada""",
            conn, params=(hari,),
        )
    finally:
        conn.close()


def ambil_candle_setelah(symbol, ts_ms):
    mulai = ceil_ke_tf(ts_ms)  # candle pertama yang dibuka setelah sinyal
    rows = exchange.fetch_ohlcv(symbol, "5m", since=mulai, limit=MAX_CANDLE_TUNGGU + 1)
    return [r for r in rows if r[0] >= mulai][:MAX_CANDLE_TUNGGU]


def evaluasi(df):
    hasil = []
    for r in df.itertuples(index=False):
        entry, tp, sl = float(r.harga_entry), float(r.take_profit), float(r.stop_loss)
        try:
            candles = ambil_candle_setelah(r.simbol, ke_ms_utc(r.dibuat_pada))
        except Exception as e:
            print(f"[skip] {r.simbol} {r.dibuat_pada}: gagal ambil candle ({e})")
            continue

        status, keluar, n = cek_hasil(candles, r.rekomendasi, entry, tp, sl)
        if status in ("BELUM_ADA_DATA", "BELUM_SELESAI"):
            hasil.append({'id': r.id, 'simbol': r.simbol, 'jalur': r.jalur, 'rekomendasi': r.rekomendasi,
                          'dibuat_pada': r.dibuat_pada, 'hasil': status, 'net_persen': None,
                          'gross_persen': None, 'tp_persen': None, 'sl_persen': None, 'candle': n})
            continue

        gross, net = hitung_pnl(r.rekomendasi, entry, keluar)
        hasil.append({
            'id': r.id, 'simbol': r.simbol, 'jalur': r.jalur, 'rekomendasi': r.rekomendasi,
            'dibuat_pada': r.dibuat_pada, 'hasil': status,
            'net_persen': round(net, 4), 'gross_persen': round(gross, 4),
            'tp_persen': abs(tp - entry) / entry * 100, 'sl_persen': abs(sl - entry) / entry * 100,
            'candle': n,
        })
    return pd.DataFrame(hasil)


# ---------- Ringkasan ----------
def ringkas(selesai, by):
    g = selesai.assign(menang=selesai.hasil.eq("TP")).groupby(by)
    out = g.agg(
        jumlah=("hasil", "size"),
        tp=("hasil", lambda s: int((s == "TP").sum())),
        sl=("hasil", lambda s: int((s == "SL").sum())),
        timeout=("hasil", lambda s: int((s == "TIMEOUT").sum())),
        win_rate=("menang", "mean"),
        rata_net=("net_persen", "mean"),
        total_net=("net_persen", "sum"),
    )
    out["win_rate"] = (out["win_rate"] * 100).round(1)
    out["rata_net"] = out["rata_net"].round(3)
    out["total_net"] = out["total_net"].round(2)
    return out


def cetak_laporan(df):
    total = len(df)
    belum = int(df.hasil.isin(["BELUM_SELESAI", "BELUM_ADA_DATA"]).sum())
    selesai = df[df.hasil.isin(["TP", "SL", "TIMEOUT"])].copy()
    if selesai.empty:
        print(f"Tidak ada sinyal yang sudah selesai dievaluasi (total {total}, belum selesai {belum}).")
        return

    print(f"\nTotal sinyal: {total} | selesai dievaluasi: {len(selesai)} | belum selesai/tanpa data: {belum}")
    print(f"Fee round-trip yang dipakai: {FEE_ROUNDTRIP_PERSEN}%")

    tp_rata = selesai.tp_persen.mean()
    sl_rata = selesai.sl_persen.mean()
    fee_rata = FEE_ROUNDTRIP_PERSEN
    breakeven = (sl_rata + fee_rata) / (tp_rata + sl_rata) * 100
    print(f"Rata-rata jarak TP {tp_rata:.3f}%, SL {sl_rata:.3f}%")
    print(f"Win rate impas (breakeven) setelah fee: {breakeven:.1f}%")

    overall = ringkas(selesai.assign(semua="SEMUA"), "semua")
    print("\n== Keseluruhan ==")
    print(overall.to_string())
    for kolom in ["jalur", "rekomendasi"]:
        print(f"\n== Per {kolom} ==")
        print(ringkas(selesai, kolom).to_string())
    print("\n== Per koin (urut jumlah sinyal) ==")
    print(ringkas(selesai, "simbol").sort_values("jumlah", ascending=False).to_string())
    print("\nWin rate = TP / semua sinyal selesai (TIMEOUT dihitung sebagai bukan menang).")


# ---------- Self-test ----------
def selftest():
    fail = 0

    def cek(nama, got, want):
        nonlocal fail
        ok = got == want
        fail += (not ok)
        print(("PASS" if ok else "FAIL"), nama, "" if ok else f"-> dapat {got}, harusnya {want}")

    # candle: [ts, open, high, low, close, volume]
    def c(o, h, l, cl):
        return [0, o, h, l, cl, 1]

    entry, tp, sl = 100.0, 101.0, 99.0
    cek("LONG kena TP", cek_hasil([c(100, 100.5, 99.8, 100.8), c(100.8, 101.2, 100.5, 101.1)], "LONG", entry, tp, sl)[0], "TP")
    cek("LONG kena SL", cek_hasil([c(100, 100.2, 98.9, 99.1)], "LONG", entry, tp, sl)[0], "SL")
    cek("LONG TP+SL candle sama -> SL",
        cek_hasil([c(100, 101.5, 98.5, 100)], "LONG", entry, tp, sl)[0], "SL")
    cek("LONG gap turun -> isi di open 97.5",
        cek_hasil([c(97.5, 98, 97, 97.8)], "LONG", entry, tp, sl)[1], 97.5)
    cek("LONG gap naik -> isi di open 102",
        cek_hasil([c(102, 102.5, 101.8, 102.2)], "LONG", entry, tp, sl)[1], 102.0)
    cek("SHORT kena TP (turun)", cek_hasil([c(100, 100.1, 98.8, 99)], "SHORT", entry, 99.0, 101.0)[0], "TP")
    cek("SHORT kena SL (naik)", cek_hasil([c(100, 101.2, 99.9, 101)], "SHORT", entry, 99.0, 101.0)[0], "SL")
    flat = [c(100, 100.3, 99.7, 100)] * MAX_CANDLE_TUNGGU
    cek("timeout setelah 12 candle", cek_hasil(flat, "LONG", entry, tp, sl)[0], "TIMEOUT")
    cek("belum selesai (candle kurang)", cek_hasil(flat[:5], "LONG", entry, tp, sl)[0], "BELUM_SELESAI")
    cek("tanpa candle", cek_hasil([], "LONG", entry, tp, sl)[0], "BELUM_ADA_DATA")
    cek("TP di candle ke-3", cek_hasil(flat[:2] + [c(100, 101.5, 100, 101)], "LONG", entry, tp, sl)[2], 3)

    g, n = hitung_pnl("LONG", 100, 101)
    cek("pnl LONG gross 1%", round(g, 6), 1.0)
    cek("pnl LONG net = gross - fee", round(n, 6), round(1.0 - FEE_ROUNDTRIP_PERSEN, 6))
    g, n = hitung_pnl("SHORT", 100, 99)
    cek("pnl SHORT untung saat harga turun", round(g, 6), 1.0)

    cek("ceil ke 5m", ceil_ke_tf(300_001), 600_000)
    cek("ceil tepat di batas", ceil_ke_tf(300_000), 300_000)

    print("\nSelftest:", "SEMUA LULUS" if fail == 0 else f"{fail} GAGAL")
    return fail


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--hari", type=int, default=7)
    p.add_argument("--csv", help="simpan detail per sinyal ke file CSV")
    p.add_argument("--selftest", action="store_true")
    args = p.parse_args()

    if args.selftest:
        raise SystemExit(1 if selftest() else 0)

    exchange.load_markets()
    df = ambil_sinyal(args.hari)
    if df.empty:
        print(f"Tidak ada sinyal dalam {args.hari} hari terakhir.")
        return
    print(f"Mengevaluasi {len(df)} sinyal...")
    hasil = evaluasi(df)
    cetak_laporan(hasil)
    if args.csv:
        hasil.to_csv(args.csv, index=False)
        print(f"\nDetail disimpan ke {args.csv}")


if __name__ == "__main__":
    main()