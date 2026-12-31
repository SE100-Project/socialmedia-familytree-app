import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MiniTree } from '../../components/genealogy/requests/MiniTree';
import { AddChildForm } from '../../components/genealogy/requests/forms/AddChildForm';
import { AddRelativeForm } from '../../components/genealogy/requests/forms/AddRelativeForm';
import { AddSpouseForm } from '../../components/genealogy/requests/forms/AddSpouseForm';
import { EditProfileForm } from '../../components/genealogy/requests/forms/EditProfileForm';
import { MarriageStatusForm } from '../../components/genealogy/requests/forms/MarriageStatusForm';
import { MarkDeceasedForm } from '../../components/genealogy/requests/forms/MarkDeceasedForm';
import type { RequestPreviewState } from '../../components/genealogy/requests/forms/PersonFields';
import { RemoveProfileForm } from '../../components/genealogy/requests/forms/RemoveProfileForm';
import {
  extractYear,
  isRequestFormType,
  type RequestFormType,
} from '../../components/genealogy/requests/request-model';
import { useRequestLookups } from '../../components/genealogy/requests/use-request-lookups';
import '../../components/genealogy/requests/requests.css';
import { Avatar, useToast } from '../../components/ui';
import type { MemberProfile } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import { mediaApi } from '../../lib/media-api';

const PAGE_TITLES: Record<RequestFormType, string> = {
  child: 'Thêm con vào cây',
  spouse: 'Thêm vợ hoặc chồng',
  marriage: 'Cập nhật hôn nhân',
  relative: 'Bổ sung người thân',
  edit: 'Đề nghị sửa hồ sơ',
  death: 'Ghi nhận người đã mất',
  hide: 'Đề nghị ẩn hồ sơ',
};

function ProfilePreviewCard({
  profile,
  branchNameById,
}: {
  profile: MemberProfile;
  branchNameById: Map<string, string>;
}) {
  const { user } = useMe();
  const t = useT();
  const portraitQuery = useQuery({
    queryKey: ['media-thumb', profile.portraitMediaId],
    queryFn: () => mediaApi.getDownloadUrl(profile.portraitMediaId!, 'thumb'),
    enabled: Boolean(profile.portraitMediaId),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const isSelf = Boolean(user?.profileId && profile.id === user.profileId);
  const genText =
    profile.generation != null ? t('Đời {generation}', { generation: profile.generation }) : null;
  const branchText = profile.branchId
    ? (branchNameById.get(profile.branchId) ?? t('Chi khác'))
    : t('Toàn họ');
  const birthYear = profile.personalFields?.birthDate?.isPrivate
    ? null
    : extractYear(profile.birthDate);
  const birthText = birthYear ? t('Sinh {date}', { date: birthYear }) : null;
  const metaParts = [genText, branchText, birthText].filter(Boolean);

  return (
    <section className="rq-card rq-card--aside" aria-label={t('Hồ sơ')}>
      <h2 className="rq-card-title rq-card-title--aside">{t('Hồ sơ')}</h2>
      <div className="rq-profile-summary">
        <Avatar
          src={portraitQuery.data?.url ?? null}
          name={profile.fullName}
          size={48}
          tone={isSelf ? 'hoe' : 'lam'}
          decorative
        />
        <div className="rq-profile-summary-text">
          <span className="rq-profile-summary-name">{profile.fullName}</span>
          {metaParts.length > 0 && (
            <span className="rq-profile-summary-meta">{metaParts.join(', ')}</span>
          )}
        </div>
      </div>
    </section>
  );
}

export function NewUpdateRequestPage() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const rawType = searchParams.get('type');
  const subjectParam = searchParams.get('subject');
  const validType = isRequestFormType(rawType) ? rawType : null;

  const { allProfiles, profileById, branches, branchNameById } = useRequestLookups(
    validType ? subjectParam : null,
  );

  const [preview, setPreview] = useState<RequestPreviewState>(null);

  const handlePreviewChange = useCallback((next: RequestPreviewState) => {
    setPreview(next);
  }, []);

  const handleCancel = useCallback(() => {
    if (location.key !== 'default' && typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/update-requests?tab=mine');
    }
  }, [location.key, navigate]);

  const handleSubmitted = useCallback(
    (requestId?: string | null) => {
      toast.show('success', t('Đã gửi đề nghị'));
      if (requestId) {
        navigate(`/update-requests?tab=mine&id=${encodeURIComponent(requestId)}`);
      } else {
        navigate('/update-requests?tab=mine');
      }
    },
    [navigate, t, toast],
  );

  if (!validType) {
    return <Navigate to="/update-requests?tab=mine&new=1" replace />;
  }

  const formProps = {
    allProfiles,
    profileById,
    branches,
    branchNameById,
    initialSubjectId: subjectParam,
    onPreviewChange: handlePreviewChange,
    onCancel: handleCancel,
    onSubmitted: handleSubmitted,
  };

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <Link to="/update-requests?tab=mine" className="rq-back-link">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{t('Đề nghị của tôi')}</span>
        </Link>
        <h1 className="rq-title">{t(PAGE_TITLES[validType])}</h1>
      </header>

      <div className="rq-two-col">
        <section className="rq-card">
          {validType === 'child' && <AddChildForm {...formProps} />}
          {validType === 'spouse' && <AddSpouseForm {...formProps} />}
          {validType === 'marriage' && <MarriageStatusForm {...formProps} />}
          {validType === 'relative' && <AddRelativeForm {...formProps} />}
          {validType === 'edit' && <EditProfileForm {...formProps} />}
          {validType === 'death' && <MarkDeceasedForm {...formProps} />}
          {validType === 'hide' && <RemoveProfileForm {...formProps} />}
        </section>

        <aside className="rq-col-aside">
          {preview?.kind === 'minitree' && (
            <section className="rq-card rq-card--aside" aria-label={t('Vị trí trên cây')}>
              <h2 className="rq-card-title rq-card-title--aside">{t('Vị trí trên cây')}</h2>
              <MiniTree
                relation={preview.relation}
                first={preview.first}
                second={preview.second}
                marital={preview.marital}
                ariaLabel={t('Vị trí trên cây')}
              />
            </section>
          )}

          {preview?.kind === 'profile' && (
            <ProfilePreviewCard profile={preview.profile} branchNameById={branchNameById} />
          )}

          <section className="rq-card rq-card--aside" aria-label={t('Sau khi gửi')}>
            <h2 className="rq-card-title rq-card-title--aside">{t('Sau khi gửi')}</h2>
            <p className="rq-after-send-text">
              {t(
                'Cây chưa thay đổi cho tới khi đề nghị được duyệt. Bạn sẽ nhận thông báo khi có kết quả.',
              )}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
