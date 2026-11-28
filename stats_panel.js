/*
 * stats_panel.js
 * 常見事故統計分析：顯示模組（把 accident_stats.js 算好的結果畫成數字卡片＋圖表）
 *
 * 需要先載入 Chart.js：
 *   <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
 *
 * 用法：
 *   StatsPanel.mount(document.getElementById('statsPanel'));
 *
 * mount 之後會自動接收熱點地圖送出的統計結果：
 *   - 地圖在同一頁：監聽 window 的 'accident-stats' 事件
 *   - 地圖放在 iframe：監聽 postMessage（type: 'accident-stats'）
 * 也可以自己呼叫 StatsPanel.render(stats)。
 */
(function (global) { 
    'use strict';

    var COLOR_BAR = '#257de0';
    var COLOR_GRID = '#e6e6e6';
    var COLOR_TEXT = '#666666';

    var root = null;
    var charts = {};

    var CSS = [
        '.sp-root{font-family:"Microsoft JhengHei",Arial,sans-serif;color:#191919;}',
        '.sp-empty{padding:28px;text-align:center;color:#777;background:#fafafa;border:1px dashed #ccc;border-radius:10px;}',
        '.sp-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px;}',
        '.sp-kpi{background:#fff;border:1px solid #e3e3e3;border-radius:10px;padding:12px 14px;}',
        '.sp-kpi .k-label{font-size:13px;color:#666;}',
        '.sp-kpi .k-value{font-size:26px;font-weight:bold;margin-top:4px;font-variant-numeric:tabular-nums;}',
        '.sp-kpi .k-sub{font-size:12px;color:#777;margin-top:2px;}',
        '.sp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:14px;}',
        '.sp-card{background:#fff;border:1px solid #e3e3e3;border-radius:10px;padding:12px 14px;}',
        '.sp-card h4{margin:0 0 2px 0;font-size:15px;}',
        '.sp-card .c-note{font-size:12px;color:#777;margin:0 0 6px 0;min-height:1em;}',
        '.sp-canvas{position:relative;height:260px;}',
        '.sp-card.tall .sp-canvas{height:340px;}',
        '.sp-card details{margin-top:6px;font-size:12px;}',
        '.sp-card summary{cursor:pointer;color:#0275d8;}',
        '.sp-card table{width:100%;border-collapse:collapse;margin-top:6px;}',
        '.sp-card th,.sp-card td{padding:3px 6px;border-bottom:1px solid #eee;text-align:right;font-variant-numeric:tabular-nums;}',
        '.sp-card th:first-child,.sp-card td:first-child{text-align:left;}',
        '.sp-nodata{display:flex;align-items:center;justify-content:center;height:100%;color:#888;font-size:13px;}',
        '.sp-hidden{display:none;}'
    ].join('\n');

    // 圖表設定：id、標題、取資料的方式、是否橫向
    var CHARTS = [
        { id: 'trend',      title: '年度事故趨勢',          type: 'line' },
        { id: 'vehicle',    title: '交通工具大類（第一當事人）' },
        { id: 'period',     title: '發生時段' },
        { id: 'weather',    title: '天候狀況' },
        { id: 'district',   title: '行政區事故件數排名',    horizontal: true, tall: true },
        { id: 'road',       title: '道路型態',              horizontal: true, tall: true },
        { id: 'cause',      title: '前十大肇因',            horizontal: true, tall: true }
    ];

    function isSet(v) { return v !== undefined && v !== null && v !== '' && v !== 'ALL'; }
    function fmt(n) { return (n || 0).toLocaleString('zh-TW'); }
    function pct(a, b, digits) {
        if (!b) return '—';
        return (a / b * 100).toFixed(digits === undefined ? 1 : digits) + '%';
    }
    function el(tag, cls, html) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (html !== undefined) e.innerHTML = html;
        return e;
    }
    function shortLabel(s, n) { s = String(s); return s.length > n ? s.slice(0, n) + '…' : s; }

    function injectCss() {
        if (document.getElementById('sp-style')) return;
        var st = el('style'); st.id = 'sp-style'; st.textContent = CSS;
        document.head.appendChild(st);
    }

    function buildSkeleton() {
        root.innerHTML = '';
        root.classList.add('sp-root');
        var empty = el('div', 'sp-empty', '請在熱點地圖選擇條件並點擊「套用篩選」，統計資料會在這裡同步更新。');
        empty.id = 'sp-empty';
        root.appendChild(empty);

        var body = el('div', 'sp-hidden'); body.id = 'sp-body';
        var kpis = el('div', 'sp-kpis'); kpis.id = 'sp-kpis';
        body.appendChild(kpis);
        var grid = el('div', 'sp-grid');
        CHARTS.forEach(function (c) {
            var card = el('div', 'sp-card' + (c.tall ? ' tall' : ''));
            card.id = 'sp-card-' + c.id;
            card.appendChild(el('h4', null, c.title));
            card.appendChild(el('p', 'c-note', ''));
            var box = el('div', 'sp-canvas');
            box.appendChild(el('canvas'));
            box.appendChild(el('div', 'sp-nodata sp-hidden', ''));
            card.appendChild(box);
            card.appendChild(el('details', null, '<summary>查看表格</summary><div class="c-table"></div>'));
            grid.appendChild(card);
        });
        body.appendChild(grid);
        root.appendChild(body);
    }

    function renderKpis(s) {
        var cat = (s.filters || {}).category;
        var onlyA1 = cat === 'A1', onlyA2 = cat === 'A2';
        // 除了年份以外都沒篩選時，占全市比例一定是 100%，不顯示
        var shareText = (s.share === null || s.total === s.base) ? '' :
            '占所選年份全市事故 ' + pct(s.total, s.base, 1);
        var items = [['事故案件數', fmt(s.total), shareText]];
        // 有篩選事故類別時，A1／A2 卡片不是 0 就是和事故案件數相同，所以不顯示
        if (!onlyA1 && !onlyA2) {
            items.push(['A1 死亡事故', fmt(s.a1), 'A1 占比 ' + pct(s.a1, s.total, 2)]);
            items.push(['A2 受傷事故', fmt(s.a2), 'A2 占比 ' + pct(s.a2, s.total, 1)]);
        }
        // A2 事故的死亡人數一定是 0（資料中 A2 沒有死亡），只看 A2 時不顯示
        if (!onlyA2) items.push(['死亡人數', fmt(s.deaths), '']);
        items.push(['受傷人數', fmt(s.injuries), s.total ? '平均每件事故 ' + (s.injuries / s.total).toFixed(2) + ' 人受傷' : '']);
        document.getElementById('sp-kpis').innerHTML = items.map(function (it) {
            return '<div class="sp-kpi"><div class="k-label">' + it[0] + '</div>' +
                   '<div class="k-value">' + it[1] + '</div>' +
                   '<div class="k-sub">' + it[2] + '</div></div>';
        }).join('');
    }

    // 每張圖要顯示的資料（buckets）、母數與說明文字
    function chartData(id, s) {
        var f = s.filters || {};
        switch (id) {
            case 'trend':
                if (s.byYear.length > 1) return { title: '年度事故趨勢', buckets: s.byYear, total: s.total, type: 'line' };
                return { title: '月份分布', buckets: s.byMonth, total: s.total, type: 'bar',
                         note: '只選了單一年份，改以月份呈現。' };
            // 已經篩選了某個條件時，那個條件的圖只會剩一條，所以不顯示
            case 'vehicle':
                if (isSet(f.vehicle)) return { hide: true };
                return { buckets: s.byVehicle, total: s.total };
            case 'period':
                if (isSet(f.period)) return { hide: true };
                return { buckets: s.byPeriod, total: s.total };
            case 'weather':
                if (isSet(f.weather)) return { hide: true };
                return { buckets: s.byWeather, total: s.total };
            case 'district':
                if (isSet(f.district)) return { hide: true };
                return { buckets: s.byDistrict.slice().sort(function (a, b) { return b.count - a.count; }), total: s.total };
            case 'road':    return { buckets: s.byRoadType.slice(0, 10), total: s.total, note: '前十種道路型態。' };
            case 'cause':
                // 只選到 2016–2019 年（肇因未公開）時，整張圖不顯示
                if (!s.causeRows) return { hide: true };
                var note = '僅統計有肇因資料的 ' + fmt(s.causeRows) + ' 件（2020 年以後），占比以此為母數；' +
                           '其中 ' + fmt(s.undeterminedCauses) + ' 件未判定肇因，不列入排名。';
                if (s.undisclosedCauses) note += '另有 ' + fmt(s.undisclosedCauses) + ' 件為 2019 年以前資料，未公開肇因。';
                return { buckets: s.topCauses, total: s.causeRows, note: note };
        }
        return { buckets: [], total: 0 };
    }

    // showA1：有篩選事故類別時，A1 件數／A1 占比一定是全部或 0，不顯示這兩欄
    function renderTable(container, buckets, total, showA1) {
        var rows = buckets.map(function (b) {
            return '<tr><td>' + b.label + '</td><td>' + fmt(b.count) + '</td><td>' + pct(b.count, total, 1) + '</td>' +
                   (showA1 ? '<td>' + fmt(b.a1) + '</td><td>' + pct(b.a1, b.count, 2) + '</td>' : '') + '</tr>';
        }).join('');
        container.innerHTML = '<table><thead><tr><th>項目</th><th>件數</th><th>占比</th>' +
                              (showA1 ? '<th>A1 件數</th><th>A1 占比</th>' : '') + '</tr></thead>' +
                              '<tbody>' + rows + '</tbody></table>';
    }

    function renderChart(cfg, s) {
        var card = document.getElementById('sp-card-' + cfg.id);
        var d = chartData(cfg.id, s);
        card.classList.toggle('sp-hidden', !!d.hide);
        if (d.hide) return;

        card.querySelector('h4').textContent = d.title || cfg.title;
        card.querySelector('.c-note').textContent = d.note || '';
        var canvas = card.querySelector('canvas');
        var nodata = card.querySelector('.sp-nodata');
        var hasData = !d.nodata && d.buckets.length > 0;
        canvas.classList.toggle('sp-hidden', !hasData);
        nodata.classList.toggle('sp-hidden', hasData);
        nodata.textContent = d.nodata || '沒有資料';
        card.querySelector('details').classList.toggle('sp-hidden', !hasData);
        if (!hasData) return;

        var showA1 = !isSet((s.filters || {}).category);
        renderTable(card.querySelector('.c-table'), d.buckets, d.total, showA1);

        var buckets = d.buckets, total = d.total;
        var type = d.type || cfg.type || 'bar';
        var labels = buckets.map(function (b) { return b.label; });
        var values = buckets.map(function (b) { return b.count; });

        var chart = charts[cfg.id];
        if (chart && chart.config.type !== type) { chart.destroy(); chart = null; }
        if (!chart) {
            var horizontal = !!cfg.horizontal;
            chart = new Chart(canvas, {
                type: type,
                data: { labels: [], datasets: [{
                    label: '事故件數', data: [],
                    backgroundColor: COLOR_BAR, borderColor: COLOR_BAR,
                    borderRadius: 4, borderSkipped: 'start',
                    borderWidth: type === 'line' ? 2 : 0,
                    pointRadius: 4, pointHoverRadius: 6, tension: 0,
                    maxBarThickness: 36
                }] },
                options: {
                    indexAxis: horizontal ? 'y' : 'x',
                    responsive: true, maintainAspectRatio: false,
                    animation: { duration: 300 },
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        legend: { display: false },
                        tooltip: { callbacks: {} }
                    },
                    scales: {
                        x: { grid: { color: horizontal ? COLOR_GRID : 'transparent' },
                             ticks: { color: COLOR_TEXT }, beginAtZero: true },
                        y: { grid: { color: horizontal ? 'transparent' : COLOR_GRID },
                             ticks: { color: COLOR_TEXT }, beginAtZero: true }
                    }
                }
            });
            charts[cfg.id] = chart;
        }

        // tooltip 與長標籤會用到最新的 buckets，所以每次更新時重新指定
        var catAxis = cfg.horizontal ? 'y' : 'x';
        chart.options.scales[catAxis].ticks.callback = function (v) { return shortLabel(this.getLabelForValue(v), 12); };
        chart.options.plugins.tooltip.callbacks = {
            title: function (items) { return buckets[items[0].dataIndex].label; },
            label: function (item) {
                var b = buckets[item.dataIndex];
                return '件數 ' + fmt(b.count) + '（占 ' + pct(b.count, total, 1) + '）';
            },
            afterLabel: function (item) {
                if (!showA1) return '';
                var b = buckets[item.dataIndex];
                return 'A1 死亡事故 ' + fmt(b.a1) + ' 件（A1 占比 ' + pct(b.a1, b.count, 2) + '）';
            }
        };
        chart.data.labels = labels;
        chart.data.datasets[0].data = values;
        chart.update();
    }

    function render(stats) {
        if (!root) return;
        var empty = document.getElementById('sp-empty');
        var body = document.getElementById('sp-body');
        if (!stats || !stats.total) {
            body.classList.add('sp-hidden');
            empty.classList.remove('sp-hidden');
            empty.textContent = !stats
                ? '請在熱點地圖選擇條件並點擊「套用篩選」，統計資料會在這裡同步更新。'
                : '沒有符合目前條件的事故，請放寬篩選條件。';
            return;
        }
        empty.classList.add('sp-hidden');
        body.classList.remove('sp-hidden');
        renderKpis(stats);
        CHARTS.forEach(function (c) { renderChart(c, stats); });
    }

    function mount(container) {
        if (typeof Chart === 'undefined') {
            container.innerHTML = '<div class="sp-empty">找不到 Chart.js，請先載入 Chart.js 再載入 stats_panel.js。</div>';
            return;
        }
        root = container;
        injectCss();
        buildSkeleton();

        global.addEventListener('accident-stats', function (e) { render(e.detail); });
        global.addEventListener('message', function (e) {
            if (e.data && e.data.type === 'accident-stats') render(e.data.stats);
        });
        if (global.AccidentStats && global.AccidentStats.latest) render(global.AccidentStats.latest);
    }

    global.StatsPanel = { mount: mount, render: render };
})(window);
