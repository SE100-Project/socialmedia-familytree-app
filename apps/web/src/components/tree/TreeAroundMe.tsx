import { CircleDot, LocateFixed } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary } from '../../lib/tree-api';
import { Avatar, Button } from '../ui';
import {
  AROUND_CENTER_RADIUS,
  AROUND_RADIUS,
  AROUND_RIM,
  aroundSectors,
  countTop,
  rimmedSector,
  type AroundPerson,
  type AroundResult,
} from './around-me';
import {
  arcPath,
  LABEL_ICON_SIZE,
  LABEL_LINE_HEIGHT,
  placeLabel,
  polar,
  sectorPath,
  type PlacedLabel,
  type Sector,
} from './ring-geometry';
import { lastWord } from './ring-layout';
import { branchToneOf, buildMemberAriaLabel, normalizeSearchText, shortName } from './tree-model';
import { TREE_SYMBOL_LABELS, TreeSymbol, type TreeSymbolKind } from './TreeSymbols';
import { useSvgScale } from './use-svg-scale';

const VIEW_HALF = 178;
const TEXT_PX = 13;
const SYMBOL_ORDER: readonly TreeSymbolKind[] = ['deceased', 'married', 'widowed', 'divorced'];

interface Cell {
  key: string;
  band: 'inner' | 'outer';
  sector: Sector;
  person: AroundPerson | null;
  rest: number;
  label: PlacedLabel | null;
}

export interface TreeAroundMeProps {
  around: AroundResult;
  viewerId: string;
  branches: readonly TreeBranchSummary[];
  normalizedSearch: string;
  onChangeCenter: (memberId: string) => void;
  onSelectProfile: (profileId: string) => void;
  /** Vòng không đủ chỗ: mở dạng danh sách tới người đang ở tâm. */
  onOpenList: (memberId: string) => void;
}

export function TreeAroundMe({
  around,
  viewerId,
  branches,
  normalizedSearch,
  onChangeCenter,
  onSelectProfile,
  onOpenList,
}: TreeAroundMeProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const scale = useSvgScale(svgRef, VIEW_HALF * 2);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const centerId = around.center.member.id;

  useEffect(() => {
    setPickedId(null);
    setActiveKey(null);
  }, [centerId]);

  const fontSize = TEXT_PX / Math.max(0.5, scale);

  const cells = useMemo<Cell[]>(() => {
    const build = (people: AroundPerson[], rest: number, band: 'inner' | 'outer'): Cell[] => {
      const total = people.length + (rest > 0 ? 1 : 0);
      const sectors = aroundSectors(total, countTop(people, around.center.family), band);
      const list: Cell[] = people.map((person, i) => {
        const sector = person.marital ? rimmedSector(sectors[i]) : sectors[i];
        const { member, title } = person;
        const deceased = !member.isAnonymous && member.status === 'DECEASED';
        const name = member.isAnonymous ? t('Khuyết danh') : shortName(member.displayName);
        const last = member.isAnonymous ? name : lastWord(member.displayName);
        const kin = title ? [t(title)] : [];
        const words = name.split(/\s+/);
        const groups = title
          ? [
              [
                [...kin, name],
                [...kin, last],
              ],
              [[name], words],
              [[last]],
            ]
          : [[[name], words], member.isAnonymous ? [] : [[last]]];
        return {
          key: member.id,
          band,
          sector,
          person,
          rest: 0,
          label: placeLabel(
            sector,
            groups.flatMap((group) => [
              deceased ? group.map((lines) => ({ lines, withIcon: true })) : [],
              group.map((lines) => ({ lines })),
            ]),
            fontSize,
          ),
        };
      });
      if (rest > 0) {
        const sector = sectors[total - 1];
        list.push({
          key: `${band}-rest`,
          band,
          sector,
          person: null,
          rest,
          label: placeLabel(sector, [[{ lines: [`+${rest}`] }]], fontSize),
        });
      }
      return list;
    };
    return [
      ...build(around.inner, around.innerRest, 'inner'),
      ...build(around.outer, around.outerRest, 'outer'),
    ];
  }, [around, fontSize, t]);

  const { center } = around;
  const isMe = center.member.id === viewerId;
  const everyone = [center, ...around.inner, ...around.outer];
  const defaultPick =
    around.inner.find((p) => p.title === 'Bố' || p.title === 'Mẹ') ?? around.inner[0] ?? center;
  const picked = everyone.find((p) => p.member.id === pickedId) ?? defaultPick;
  const pickedMeta = [
    picked.title ? t(picked.title) : null,
    picked.member.generation != null
      ? t(picked.title ? 'đời {generation}' : 'Đời {generation}', {
          generation: picked.member.generation,
        })
      : null,
  ]
    .filter(Boolean)
    .join(', ');

  const present = new Set<TreeSymbolKind>();
  for (const person of everyone) {
    if (!person.member.isAnonymous && person.member.status === 'DECEASED') present.add('deceased');
    if (person.marital) present.add(person.marital);
  }

  const isDimmed = (person: AroundPerson) =>
    Boolean(normalizedSearch) &&
    !normalizeSearchText(person.member.displayName).includes(normalizedSearch);

  const tabKeys = [center.member.id, ...cells.map((c) => c.key)];
  const tabStop = activeKey && tabKeys.includes(activeKey) ? activeKey : center.member.id;

  const focusKey = (key: string) => {
    setActiveKey(key);
    Array.from(svgRef.current?.querySelectorAll<SVGGElement>('[data-around-id]') ?? [])
      .find((el) => el.getAttribute('data-around-id') === key)
      ?.focus();
  };

  const handleKeyDown = (
    event: ReactKeyboardEvent<SVGGElement>,
    key: string,
    activate: () => void,
  ) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate();
      return;
    }
    const at = tabKeys.indexOf(key);
    let next: string | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = tabKeys[(at + 1) % tabKeys.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = tabKeys[(at - 1 + tabKeys.length) % tabKeys.length];
    } else if (event.key === 'Home') {
      next = tabKeys[0];
    } else {
      return;
    }
    event.preventDefault();
    if (next) focusKey(next);
  };

  const ariaFor = (person: AroundPerson) => {
    const label = buildMemberAriaLabel({
      member: person.member,
      family: person.family,
      isSelf: person.member.id === viewerId,
      t,
    });
    return person.title && person.member.id !== viewerId ? `${t(person.title)}: ${label}` : label;
  };

  const centerLines = isMe
    ? [t('Bạn')]
    : center.member.isAnonymous
      ? t('Khuyết danh').split(/\s+/)
      : shortName(center.member.displayName).split(/\s+/);
  const centerFont = isMe ? fontSize * 1.25 : fontSize;
  const symbolSize = 22;

  return (
    <div className="tr-around">
      <div className="tr-around-stage">
        <svg
          ref={svgRef}
          role="group"
          aria-label={t('Những người quanh {name}', {
            name: isMe
              ? t('bạn')
              : center.member.isAnonymous
                ? t('Khuyết danh')
                : center.member.displayName,
          })}
          viewBox={`${-VIEW_HALF} ${-VIEW_HALF} ${VIEW_HALF * 2} ${VIEW_HALF * 2}`}
          className="tr-around-svg"
        >
          <g
            role="button"
            tabIndex={tabStop === center.member.id ? 0 : -1}
            aria-label={ariaFor(center)}
            aria-pressed={picked.member.id === center.member.id}
            data-around-id={center.member.id}
            className={[
              'tr-ring-cell',
              `tr-tone-${branchToneOf(center.member.branchId ?? center.family.branchId, branches)}`,
              isMe ? 'is-self' : '',
              center.member.isAnonymous ? 'is-anonymous' : '',
              !center.member.isAnonymous && center.member.status === 'DECEASED'
                ? 'is-deceased'
                : '',
              picked.member.id === center.member.id ? 'is-picked' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => setPickedId(center.member.id)}
            onFocus={() => setActiveKey(center.member.id)}
            onKeyDown={(event) =>
              handleKeyDown(event, center.member.id, () => setPickedId(center.member.id))
            }
          >
            <circle r={AROUND_CENTER_RADIUS} className="tr-ring-shape" />
            <text
              className="tr-ring-text"
              fontSize={centerFont}
              textAnchor="middle"
              aria-hidden="true"
            >
              {centerLines.map((line, i) => (
                <tspan
                  key={i}
                  x={0}
                  y={(i + 0.5 - centerLines.length / 2) * centerFont * LABEL_LINE_HEIGHT}
                  dominantBaseline="central"
                >
                  {line}
                </tspan>
              ))}
            </text>
          </g>

          {cells.map((cell) => {
            const { person, sector, label } = cell;
            const activate = () => {
              if (person) setPickedId(person.member.id);
              else onOpenList(center.member.id);
            };
            const isSpouseOfCenter =
              person !== null &&
              cell.band === 'inner' &&
              person.family.id === center.family.id &&
              person.member.status !== 'DECEASED';
            const lineHeight = fontSize * LABEL_LINE_HEIGHT;
            const iconSize = fontSize * LABEL_ICON_SIZE;
            const labelTop = label
              ? label.y - (label.lines.length * lineHeight + (label.withIcon ? iconSize : 0)) / 2
              : 0;
            const rimRadius = sector.outer + 3 + AROUND_RIM / 2;
            const symbolAt = polar(
              rimRadius,
              sector.start +
                Math.min((symbolSize / 2 + 2) / rimRadius, (sector.end - sector.start) / 2),
            );
            return (
              <g
                key={cell.key}
                role="button"
                tabIndex={tabStop === cell.key ? 0 : -1}
                aria-label={
                  person ? ariaFor(person) : t('Còn {n} người, mở danh sách', { n: cell.rest })
                }
                aria-pressed={person ? picked.member.id === person.member.id : undefined}
                data-around-id={cell.key}
                className={[
                  'tr-ring-cell',
                  person
                    ? `tr-tone-${branchToneOf(person.member.branchId ?? person.family.branchId, branches)}`
                    : 'is-rest',
                  cell.band === 'outer' ? 'is-level-4' : '',
                  isSpouseOfCenter ? 'is-spouse' : '',
                  person?.member.id === viewerId ? 'is-self' : '',
                  person?.member.isAnonymous ? 'is-anonymous' : '',
                  person && !person.member.isAnonymous && person.member.status === 'DECEASED'
                    ? 'is-deceased'
                    : '',
                  person && picked.member.id === person.member.id ? 'is-picked' : '',
                  person && isDimmed(person) ? 'is-dimmed' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={activate}
                onFocus={() => setActiveKey(cell.key)}
                onKeyDown={(event) => handleKeyDown(event, cell.key, activate)}
              >
                <path d={sectorPath(sector)} className="tr-ring-shape" fillRule="evenodd" />
                {label?.withIcon && (
                  <TreeSymbol
                    kind="deceased"
                    size={iconSize}
                    x={label.x - iconSize / 2}
                    y={labelTop}
                    className="tr-ring-candle"
                  />
                )}
                {label && (
                  <text
                    className="tr-ring-text"
                    fontSize={fontSize}
                    textAnchor="middle"
                    aria-hidden="true"
                  >
                    {label.lines.map((line, i) => (
                      <tspan
                        key={i}
                        x={label.x}
                        y={labelTop + (label.withIcon ? iconSize : 0) + lineHeight * (i + 0.5)}
                        dominantBaseline="central"
                      >
                        {line}
                      </tspan>
                    ))}
                  </text>
                )}
                {person?.marital && (
                  <g className={`tr-ring-spouse tr-ring-spouse--${person.marital}`}>
                    <path
                      d={arcPath(rimRadius, sector.start, sector.end)}
                      className="tr-ring-spouse-line"
                      style={{ strokeWidth: AROUND_RIM }}
                    />
                    <TreeSymbol
                      kind={person.marital}
                      size={symbolSize}
                      x={symbolAt.x - symbolSize / 2}
                      y={symbolAt.y - symbolSize / 2}
                    />
                  </g>
                )}
              </g>
            );
          })}
          <circle r={AROUND_RADIUS} fill="none" pointerEvents="none" />
        </svg>

        {!isMe && (
          <button
            type="button"
            className="tr-around-home"
            aria-label={t('Về chỗ tôi')}
            title={t('Về chỗ tôi')}
            onClick={() => onChangeCenter(viewerId)}
          >
            <LocateFixed size={20} aria-hidden="true" />
          </button>
        )}
      </div>

      {present.size > 0 && (
        <ul className="tr-around-symbols" aria-label={t('Chú giải ký hiệu')}>
          {SYMBOL_ORDER.filter((kind) => present.has(kind)).map((kind) => (
            <li key={kind} className="tr-legend-item">
              <TreeSymbol kind={kind} size={22} />
              <span>{t(TREE_SYMBOL_LABELS[kind])}</span>
            </li>
          ))}
        </ul>
      )}

      <section className="tr-around-card" aria-live="polite">
        <div className="tr-around-person">
          <Avatar
            name={picked.member.displayName}
            src={picked.member.isAnonymous ? null : picked.member.portraitUrl}
            size={48}
            decorative
            tone={picked.member.id === viewerId ? 'hoe' : 'lam'}
            className={picked.member.status === 'DECEASED' ? 'tr-avatar--deceased' : ''}
          />
          <div className="tr-around-copy">
            <strong>
              {picked.member.isAnonymous ? t('Khuyết danh') : picked.member.displayName}
            </strong>
            {pickedMeta && <span>{pickedMeta}</span>}
          </div>
        </div>
        <div className="tr-around-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onSelectProfile(picked.member.id)}
          >
            {t('Xem hồ sơ')}
          </Button>
          {picked.member.id !== center.member.id && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => onChangeCenter(picked.member.id)}
            >
              <CircleDot size={18} aria-hidden="true" />
              <span>{t('Lấy làm tâm')}</span>
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
