import {NextResponse} from "next/server";

export async function GET() {
  const base = process.env.DAR_API_URL || "https://sbcnav.137-23-58-53.sslip.io";
  try {
    const stations = new Map<string,string>();
    let count = 0;
    for (let page=1; ; page++) {
      const response = await fetch(base.replace(/\/$/,"")+`/api/stations?page_size=500&page=${page}`, {
        signal:AbortSignal.timeout(12000), next:{revalidate:300}
      });
      if (!response.ok) throw Error();
      const {data} = await response.json();
      if (!data.items.length) throw Error();
      for (const station of data.items) {
        if (station.station_code) stations.set(station.station_code, station.station_name || "");
      }
      count += data.items.length;
      if (count >= data.pagination.total) break;
    }
    if (!stations.size) throw Error();
    return NextResponse.json([...stations].sort(([a],[b])=>a.localeCompare(b)));
  } catch {
    return NextResponse.json({detail:"Station directory unavailable."},{status:502});
  }
}
