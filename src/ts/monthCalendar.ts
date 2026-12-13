/** 月カレンダー（記録した日に色がつく）。ライブラリなし・DOM APIだけで描く（文字列は textContent で入れるのでXSS対策済み） */

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export interface MonthCalendarOptions {
  /** 件数の単位（例：「件」） */
  unit: string;
  /** 月の合計の前につく言葉（例：「記録した日」） */
  summaryLabel: string;
}

export interface MonthCalendar {
  /** YYYY-MM-DD → 件数 */
  update(counts: Map<string, number>): void;
}

export function toDateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function level(count: number): number {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  return 3;
}

export function createMonthCalendar(container: HTMLElement, options: MonthCalendarOptions): MonthCalendar {
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  let counts = new Map<string, number>();

  const head = document.createElement('div');
  head.className = 'month-cal__head';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'month-cal__nav';
  prevBtn.setAttribute('aria-label', '前の月');
  prevBtn.textContent = '‹';
  const title = document.createElement('span');
  title.className = 'month-cal__title';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'month-cal__nav';
  nextBtn.setAttribute('aria-label', '次の月');
  nextBtn.textContent = '›';
  head.append(prevBtn, title, nextBtn);

  const grid = document.createElement('div');
  grid.className = 'month-cal__grid';
  const summary = document.createElement('p');
  summary.className = 'month-cal__summary';

  container.replaceChildren(head, grid, summary);

  function render(): void {
    const today = new Date();
    const todayKey = toDateKey(today);
    const isCurrentMonth = year === today.getFullYear() && month === today.getMonth();
    title.textContent = `${year}年${month + 1}月`;
    nextBtn.disabled = isCurrentMonth;

    const cells: HTMLElement[] = WEEKDAYS.map((w) => {
      const el = document.createElement('span');
      el.className = 'month-cal__weekday';
      el.textContent = w;
      return el;
    });

    const first = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    for (let i = 0; i < first.getDay(); i++) {
      const blank = document.createElement('span');
      blank.className = 'month-cal__cell month-cal__cell--blank';
      cells.push(blank);
    }

    let activeDays = 0;
    let total = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const key = toDateKey(new Date(year, month, d));
      const count = counts.get(key) ?? 0;
      if (count > 0) {
        activeDays++;
        total += count;
      }
      const cell = document.createElement('span');
      cell.className = `month-cal__cell month-cal__cell--lv${level(count)}`;
      if (key === todayKey) cell.classList.add('is-today');
      cell.textContent = String(d);
      cell.title = count > 0 ? `${month + 1}/${d}：${count}${options.unit}` : `${month + 1}/${d}`;
      cells.push(cell);
    }
    grid.replaceChildren(...cells);
    summary.textContent = `${options.summaryLabel} ${activeDays}日（${total}${options.unit}）`;
  }

  prevBtn.addEventListener('click', () => {
    month -= 1;
    if (month < 0) {
      month = 11;
      year -= 1;
    }
    render();
  });
  nextBtn.addEventListener('click', () => {
    if (nextBtn.disabled) return;
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    render();
  });

  render();
  return {
    update(next: Map<string, number>): void {
      counts = next;
      render();
    },
  };
}
