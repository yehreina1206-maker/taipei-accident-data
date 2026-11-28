/*
 * accident_stats.js
 * 常見事故統計分析：計算模組（只負責「算」，不負責「畫」）
 *
 * 熱點地圖 (index.html) 每次套用篩選後呼叫：
 *     AccidentStats.publish(filtered, dataset, filters)
 *   - filtered：符合篩選條件的事故陣列（與熱點地圖顯示的是同一份）
 *   - dataset ：所選年份的全市事故陣列（用來算「占全市比例」）
 *   - filters ：目前的篩選值 { year, district, vehicle, period, weather, category }
 *
 * 統計結果（小型物件）會用兩種方式送出，前端頁面任選一種接收即可：
 *   1. 同一頁面：window.addEventListener('accident-stats', e => e.detail)
 *   2. 地圖放在 iframe 裡：父頁面 window.addEventListener('message', ...)，
 *      e.data = { type: 'accident-stats', stats: {...} }
 *   清除重設時送出的 stats 為 null。
 *
 * 每筆事故資料欄位（由 notebook 產生的 data_20xx.js）：
 *   [0]緯度 [1]經度 [2]年份 [3]行政區索引 [4]車種大類索引 [5]時段索引
 *   [6]天候大類索引 [7]是否A1(1/0) [8]"0死 1傷" [9]"2024年06月06日 21點40分"
 *   [10]地點 [11]第一當事人車種 [12]"天候 / 路型" [13]主要肇因
 */
(function (global) {
    'use strict';

    var LABELS = {
        district: ['中山區', '中正區', '信義區', '內湖區', '北投區', '南港區',
                   '士林區', '大同區', '大安區', '文山區', '松山區', '萬華區'],
        vehicle:  ['機車', '小客車', '大客／貨車', '慢車／自行車', '行人', '其他／未知'],
        period:   ['清晨 (04-06時)', '上午通勤 (07-11時)', '下午 (12-16時)',
                   '傍晚尖峰 (17-19時)', '夜間深夜 (20-03時)'],
        weather:  ['晴', '陰', '雨', '其他／未知']
    };

    // 肇因欄位：2016–2019 年資料為「2019年前未公開」（沒有肇因資料，不納入肇因統計）
    var UNDISCLOSED_CAUSE = /未公開/;
    // 有資料但「沒有判定出原因」的值，不列入前十大肇因排名，另外計數
    var UNDETERMINED_CAUSE = /^(不明原因肇事|尚未發現肇事因素)$|無法釐清/;

    function newBucket(label) { return { label: label, count: 0, a1: 0 }; }

    function fixedBuckets(labels) {
        return labels.map(function (l) { return newBucket(l); });
    }

    function addTo(bucket, isA1) {
        bucket.count += 1;
        if (isA1) bucket.a1 += 1;
    }

    function addToMap(map, key, isA1) {
        if (!map[key]) map[key] = newBucket(key);
        addTo(map[key], isA1);
    }

    function topN(map, n) {
        return Object.keys(map)
            .map(function (k) { return map[k]; })
            .sort(function (a, b) { return b.count - a.count; })
            .slice(0, n);
    }

    function filterLabels(f) {
        f = f || {};
        function pick(key, val, allText) {
            if (val === undefined || val === null || val === 'ALL') return allText;
            return LABELS[key] ? (LABELS[key][parseInt(val, 10)] || val) : val;
        }
        return {
            year:     (!f.year || f.year === 'ALL') ? '2016–2025 全部年份' : f.year + ' 年',
            district: pick('district', f.district, '全台北市'),
            vehicle:  pick('vehicle', f.vehicle, '全部交通工具'),
            period:   pick('period', f.period, '全時段'),
            weather:  pick('weather', f.weather, '全部天候'),
            category: (!f.category || f.category === 'ALL') ? 'A1 + A2'
                      : (f.category === 'A1' ? '僅 A1（死亡）' : '僅 A2（受傷）')
        };
    }

    function compute(rows, baseRows, filters) {
        rows = rows || [];
        var s = {
            filters: filters || {},
            filterLabels: filterLabels(filters),
            total: rows.length,
            base: baseRows ? baseRows.length : null,   // 所選年份全市事故件數
            a1: 0, a2: 0,
            deaths: 0, injuries: 0,
            byVehicle:  fixedBuckets(LABELS.vehicle),
            byPeriod:   fixedBuckets(LABELS.period),
            byWeather:  fixedBuckets(LABELS.weather),
            byDistrict: fixedBuckets(LABELS.district),
            byMonth:    fixedBuckets(Array.apply(null, Array(12)).map(function (_, m) { return (m + 1) + '月'; })),
            byYear:     [],
            byRoadType: [],
            topCauses:  [],
            causeRows: 0,           // 有肇因資料的件數（2020 年以後）
            undisclosedCauses: 0,   // 肇因未公開的件數（2019 年以前）
            undeterminedCauses: 0   // 有資料但未判定肇因的件數
        };

        var yearMap = {}, roadMap = {}, causeMap = {};

        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            var isA1 = r[7] === 1;
            if (isA1) s.a1 += 1; else s.a2 += 1;

            var dm = /(\d+)\s*死\s*(\d+)\s*傷/.exec(r[8] || '');
            if (dm) { s.deaths += parseInt(dm[1], 10); s.injuries += parseInt(dm[2], 10); }

            if (s.byVehicle[r[4]])  addTo(s.byVehicle[r[4]], isA1);
            if (s.byPeriod[r[5]])   addTo(s.byPeriod[r[5]], isA1);
            if (s.byWeather[r[6]])  addTo(s.byWeather[r[6]], isA1);
            if (s.byDistrict[r[3]]) addTo(s.byDistrict[r[3]], isA1);
            addToMap(yearMap, String(r[2]), isA1);

            // 時間字串固定格式 "YYYY年MM月DD日 HH點MM分"
            var mo = parseInt(String(r[9] || '').substr(5, 2), 10);
            if (!isNaN(mo) && s.byMonth[mo - 1]) addTo(s.byMonth[mo - 1], isA1);

            var parts = String(r[12] || '').split(' / ');
            addToMap(roadMap, parts.length > 1 ? parts[1] : '未知', isA1);

            var cause = r[13] || '';
            if (!cause || UNDISCLOSED_CAUSE.test(cause)) {
                s.undisclosedCauses += 1;
            } else {
                s.causeRows += 1;
                if (UNDETERMINED_CAUSE.test(cause)) s.undeterminedCauses += 1;
                else addToMap(causeMap, cause, isA1);
            }

        }

        s.a1Rate = s.total ? s.a1 / s.total : 0;
        s.share = s.base ? s.total / s.base : null;
        s.byYear = Object.keys(yearMap).sort().map(function (k) { return yearMap[k]; });
        s.byRoadType = topN(roadMap, 15);
        s.topCauses = topN(causeMap, 10);
        return s;
    }

    function emit(stats) {
        AccidentStats.latest = stats;
        try {
            global.dispatchEvent(new CustomEvent('accident-stats', { detail: stats }));
        } catch (e) { /* 舊瀏覽器不支援 CustomEvent 時略過 */ }
        if (global.parent && global.parent !== global) {
            global.parent.postMessage({ type: 'accident-stats', stats: stats }, '*');
        }
    }

    // 篩選規則與熱點地圖 (index.html) 的 runFilter 相同，供獨立的統計頁面使用
    function filterRows(rows, f) {
        f = f || {};
        function on(v) { return v !== undefined && v !== null && v !== 'ALL'; }
        var dist = on(f.district) ? parseInt(f.district, 10) : null,
            veh  = on(f.vehicle)  ? parseInt(f.vehicle, 10)  : null,
            per  = on(f.period)   ? parseInt(f.period, 10)   : null,
            wea  = on(f.weather)  ? parseInt(f.weather, 10)  : null,
            cat  = on(f.category) ? f.category : null;
        return (rows || []).filter(function (r) {
            if (dist !== null && r[3] !== dist) return false;
            if (veh  !== null && r[4] !== veh)  return false;
            if (per  !== null && r[5] !== per)  return false;
            if (wea  !== null && r[6] !== wea)  return false;
            if (cat === 'A1' && r[7] !== 1) return false;
            if (cat === 'A2' && r[7] !== 0) return false;
            return true;
        });
    }

    var AccidentStats = {
        LABELS: LABELS,
        latest: null,
        compute: compute,
        filterRows: filterRows,
        publish: function (filtered, dataset, filters) {
            var stats = compute(filtered, dataset, filters);
            emit(stats);
            return stats;
        },
        reset: function () { emit(null); }
    };

    global.AccidentStats = AccidentStats;
    if (typeof module !== 'undefined' && module.exports) module.exports = AccidentStats;
})(typeof window !== 'undefined' ? window : globalThis);
