import { Heart, Plus } from 'lucide-react';
import { TreeSymbol } from '../../tree/TreeSymbols';
import { Avatar } from '../../ui';
import './requests.css';

export interface MiniTreeNode {
  name: string;
  subtitle?: string | null;
  isNew?: boolean;
  isSelf?: boolean;
  isDeceased?: boolean;
}

export interface MiniTreeProps {
  relation: 'PARENT_CHILD' | 'SPOUSE';
  first: MiniTreeNode;
  second: MiniTreeNode;
  /** Tình trạng hôn nhân sau khi được duyệt; bỏ trống khi nối mới. */
  marital?: 'married' | 'divorced';
  ariaLabel?: string;
}

function MiniTreeCard({ node }: { node: MiniTreeNode }) {
  const classes = [
    'rq-minitree-node',
    node.isNew ? 'rq-minitree-node--new' : '',
    !node.isNew && node.isSelf ? 'rq-minitree-node--self' : '',
    !node.isNew && node.isDeceased ? 'rq-minitree-node--deceased' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes}>
      {node.isNew ? (
        <span className="rq-minitree-new-badge" aria-hidden="true">
          <Plus size={16} />
        </span>
      ) : (
        <Avatar
          name={node.name}
          size={32}
          tone={node.isSelf ? 'hoe' : 'lam'}
          decorative
        />
      )}
      <div className="rq-minitree-text">
        <span className="rq-minitree-name">{node.name}</span>
        {node.subtitle && <span className="rq-minitree-sub">{node.subtitle}</span>}
      </div>
    </div>
  );
}

export function MiniTree({ relation, first, second, marital, ariaLabel }: MiniTreeProps) {
  const isVertical = relation === 'PARENT_CHILD';

  return (
    <div className="rq-minitree-wrap">
      <div
        className={`rq-minitree ${isVertical ? 'rq-minitree--vertical' : 'rq-minitree--horizontal'}`}
        role="group"
        aria-label={ariaLabel}
      >
        <MiniTreeCard node={first} />
        {isVertical ? (
          <span className="rq-minitree-vline" aria-hidden="true" />
        ) : (
          <span className="rq-minitree-hconn" aria-hidden="true">
            <span className="rq-minitree-hline" />
            {marital ? (
              <TreeSymbol kind={marital} size={26} />
            ) : (
              <span className="rq-minitree-heart">
                <Heart size={13} />
              </span>
            )}
            <span className="rq-minitree-hline" />
          </span>
        )}
        <MiniTreeCard node={second} />
      </div>
    </div>
  );
}
