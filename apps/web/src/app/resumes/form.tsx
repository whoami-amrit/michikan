import { zodResolver } from '@hookform/resolvers/zod';
import {
  Add01Icon,
  AlertCircleIcon,
  Cancel01Icon,
  InformationCircleIcon,
} from '@hugeicons/core-free-icons';
import { Resume } from 'db';
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Controller,
  type FieldErrors,
  FormProvider,
  SubmitHandler,
  useFieldArray,
  useForm,
  useFormContext as useRHFFormContext,
  useWatch,
} from 'react-hook-form';
import { useNavigate } from 'react-router';
import { CreateResumeSchema, ICreateResumeDto, ICreateResumeDtoInput, IResumeJson } from 'shared';

import { HighlightsInput } from '@/components/highlights-input';
import { ResumeLintFindings } from '@/components/resume-lint-findings';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
  FieldSet,
} from '@/components/ui/field';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { MonthPicker } from '@/components/ui/month-picker';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { SortableDragHandle, SortableItem, SortableList } from '@/components/ui/sortable';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toast';
import {
  computeAppendedSummary,
  DEFAULT_RESUME_NAME,
  getBlankResumeFormValues,
  type IResumeFormHandle,
  SUMMARY_MAX_LENGTH,
} from '@/lib/resume-form';
import {
  type IResumeJumpTarget,
  resumeBulletFieldId,
  resumeFieldId,
  resumeLintContext,
  useResumeLint,
} from '@/lib/resume-lint';
import { api, cn, convertNullsToUndefined, getErrorToastContent } from '@/lib/utils';

type ResumeFormProps =
  | {
      type: 'edit';
      id: string;
      data: ICreateResumeDto;
      mutate: () => void;
      jumpTo?: IResumeJumpTarget;
      name?: never;
      onNameChange?: never;
      initialValues?: never;
      hydrationKey?: never;
      onValuesChange?: never;
      onFirstDirty?: never;
      onBeforeSubmit?: never;
      onPublish?: never;
      onSubmitValid?: never;
      autoTriggerValidation?: never;
      footerLeft?: never;
      footerRightExtra?: never;
      submitLabel?: never;
      initialTab?: never;
      stickyOffsetClass?: never;
      formHandleRef?: RefObject<IResumeFormHandle | null>;
    }
  | {
      type: 'new';
      id?: never;
      data?: never;
      mutate?: never;
      jumpTo?: never;
      name?: string;
      onNameChange?: (name: string) => void;
      initialValues?: ICreateResumeDtoInput;
      hydrationKey?: never;
      onValuesChange?: (values: ICreateResumeDtoInput) => void;
      onFirstDirty?: (values: ICreateResumeDtoInput) => void;
      onBeforeSubmit?: () => void;
      onPublish?: never;
      onSubmitValid?: never;
      autoTriggerValidation?: never;
      footerLeft?: ReactNode;
      footerRightExtra?: ReactNode;
      submitLabel?: never;
      initialTab?: string;
      stickyOffsetClass?: never;
      formHandleRef?: RefObject<IResumeFormHandle | null>;
    }
  | {
      type: 'draft';
      id?: never;
      data?: never;
      mutate?: never;
      jumpTo?: never;
      initialValues: ICreateResumeDtoInput;
      hydrationKey?: string | number;
      name?: string;
      onNameChange?: (name: string) => void;
      onValuesChange?: (values: ICreateResumeDtoInput) => void;
      onFirstDirty?: never;
      onBeforeSubmit?: never;
      onPublish: (validData: ICreateResumeDto) => Promise<void>;
      onSubmitValid?: never;
      autoTriggerValidation?: boolean;
      footerLeft?: ReactNode;
      footerRightExtra?: ReactNode;
      submitLabel?: string;
      initialTab?: string;
      stickyOffsetClass?: never;
      formHandleRef?: RefObject<IResumeFormHandle | null>;
    }
  | {
      type: 'guest';
      id?: never;
      data?: never;
      mutate?: never;
      jumpTo?: IResumeJumpTarget;
      initialValues: ICreateResumeDtoInput;
      hydrationKey?: string | number;
      name?: string;
      onNameChange?: (name: string) => void;
      onValuesChange?: (values: ICreateResumeDtoInput) => void;
      onFirstDirty?: never;
      onBeforeSubmit?: never;
      onPublish?: never;
      onSubmitValid: (validData: ICreateResumeDto) => void | Promise<void>;
      autoTriggerValidation?: boolean;
      footerLeft?: ReactNode;
      footerRightExtra?: ReactNode;
      submitLabel?: string;
      initialTab?: string;
      stickyOffsetClass?: string;
      formHandleRef?: RefObject<IResumeFormHandle | null>;
    };

const useFormContext = () => useRHFFormContext<ICreateResumeDtoInput, unknown, ICreateResumeDto>();

const TabKeys: Record<string, keyof IResumeJson> = {
  PersonalInfo: 'personalInfo',
  Skills: 'skills',
  Experience: 'experience',
  Education: 'education',
  Projects: 'projects',
  Summary: 'summary',
};

const tabs = [
  [TabKeys.PersonalInfo, 'Personal Info'],
  [TabKeys.Skills, 'Skills'],
  [TabKeys.Experience, 'Experience'],
  [TabKeys.Education, 'Education'],
  [TabKeys.Projects, 'Projects'],
  [TabKeys.Summary, 'Summary'],
] as const;

function SectionEmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed px-6 py-10 text-center">
      <div className="flex max-w-sm flex-col gap-1">
        <p className="font-heading text-base font-medium text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground text-balance">{description}</p>
      </div>
      <Button type="button" variant="secondary" onClick={onAction}>
        <Icon icon={Add01Icon} />
        {actionLabel}
      </Button>
    </div>
  );
}

function PersonalInfoTab() {
  const {
    register,
    formState: { errors },
  } = useFormContext();

  const personalErrors = errors.json?.personalInfo;

  return (
    <FieldGroup>
      <FieldSet>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(personalErrors?.name) || undefined}>
            <FieldLabel htmlFor={resumeFieldId('json.personalInfo.name')}>Name</FieldLabel>
            <Input
              {...register('json.personalInfo.name')}
              id={resumeFieldId('json.personalInfo.name')}
              type="text"
              autoComplete="name"
              placeholder="Jane Doe"
              aria-invalid={Boolean(personalErrors?.name) || undefined}
            />
            <FieldError errors={[personalErrors?.name]} />
          </Field>
          <Field data-invalid={Boolean(personalErrors?.email) || undefined}>
            <FieldLabel htmlFor={resumeFieldId('json.personalInfo.email')}>Email</FieldLabel>
            <Input
              {...register('json.personalInfo.email')}
              id={resumeFieldId('json.personalInfo.email')}
              type="email"
              autoComplete="email"
              placeholder="jane@domain.dev"
              aria-invalid={Boolean(personalErrors?.email) || undefined}
            />
            <FieldError errors={[personalErrors?.email]} />
            <ResumeLintFindings fieldName="json.personalInfo.email" />
          </Field>
          <Field data-invalid={Boolean(personalErrors?.github) || undefined}>
            <FieldLabel htmlFor={resumeFieldId('json.personalInfo.github')}>
              GitHub or GitLab <span className="font-normal text-muted-foreground">(Optional)</span>
            </FieldLabel>
            <Input
              {...register('json.personalInfo.github')}
              id={resumeFieldId('json.personalInfo.github')}
              type="url"
              placeholder="https://github.com/username"
              aria-invalid={Boolean(personalErrors?.github) || undefined}
            />
            <FieldError errors={[personalErrors?.github]} />
          </Field>
          <Field data-invalid={Boolean(personalErrors?.phone) || undefined}>
            <FieldLabel htmlFor={resumeFieldId('json.personalInfo.phone')}>
              Phone <span className="font-normal text-muted-foreground">(Optional)</span>
            </FieldLabel>
            <Input
              {...register('json.personalInfo.phone')}
              id={resumeFieldId('json.personalInfo.phone')}
              type="tel"
              autoComplete="tel"
              placeholder="123-456-7890"
              aria-invalid={Boolean(personalErrors?.phone) || undefined}
            />
            <FieldError errors={[personalErrors?.phone]} />
          </Field>
        </FieldGroup>
      </FieldSet>
      <FieldSeparator />
      <FieldSet>
        <Field data-invalid={Boolean(personalErrors?.portfolio) || undefined}>
          <FieldLabel htmlFor={resumeFieldId('json.personalInfo.portfolio')}>
            Portfolio or Website{' '}
            <span className="font-normal text-muted-foreground">(Optional)</span>
          </FieldLabel>
          <FieldDescription>
            Personal website, portfolio, or LinkedIn URL. Rendered cleanly without{' '}
            <code className="inline">https://www.</code> in your PDF.
          </FieldDescription>
          <Input
            {...register('json.personalInfo.portfolio')}
            id={resumeFieldId('json.personalInfo.portfolio')}
            type="url"
            placeholder="https://your-portfolio.dev"
            aria-invalid={Boolean(personalErrors?.portfolio) || undefined}
          />
          <FieldError errors={[personalErrors?.portfolio]} />
        </Field>
      </FieldSet>
    </FieldGroup>
  );
}

const MAX_SKILLS = 10;

function SkillsTab() {
  const {
    register,
    formState: { errors },
  } = useFormContext();
  const { fields, append, remove, move } = useFieldArray<ICreateResumeDtoInput, 'json.skills'>({
    name: 'json.skills',
  });

  const handleAddCategory = () => {
    append({ category: '', skills: '' });
  };

  return (
    <FieldGroup>
      <FieldSet id={resumeFieldId('json.skills')}>
        <ResumeLintFindings fieldName="json.skills" />
        {fields.length === 0 ? (
          <SectionEmptyState
            title="No skill categories yet"
            description="Group technical skills into concise categories like Languages, Frameworks, and Infrastructure."
            actionLabel="Add Category"
            onAction={handleAddCategory}
          />
        ) : (
          <>
            <div className="hidden sm:grid sm:grid-cols-[2.25rem_12.5rem_minmax(0,1fr)_2.25rem] sm:gap-3">
              <div aria-hidden />
              <span className="text-sm font-medium text-foreground">Category</span>
              <span className="text-sm font-medium text-foreground">Skills</span>
              <div aria-hidden />
            </div>
            <SortableList
              items={fields.map((field) => field.id)}
              onReorder={move}
              className="gap-4"
            >
              {fields.map((field, index) => {
                const categoryError = errors.json?.skills?.[index]?.category;
                const skillsError = errors.json?.skills?.[index]?.skills;
                const categoryId = resumeFieldId(`json.skills.${index}.category`);
                const skillsId = resumeFieldId(`json.skills.${index}.skills`);

                return (
                  <SortableItem key={field.id} id={field.id}>
                    <Card
                      size="sm"
                      className="px-(--card-spacing) sm:overflow-visible sm:rounded-none sm:bg-transparent sm:p-0 sm:shadow-none sm:ring-0 group-data-[dragging]/sortable-item:sm:rounded-2xl group-data-[dragging]/sortable-item:sm:bg-card group-data-[dragging]/sortable-item:sm:p-2"
                    >
                      <div className="grid grid-cols-[minmax(0,1fr)_2.25rem_2.25rem] items-start gap-2.5 sm:grid-cols-[2.25rem_12.5rem_minmax(0,1fr)_2.25rem] sm:gap-3">
                        <SortableDragHandle
                          size="icon"
                          aria-label={`Reorder skill category ${index + 1}`}
                          className="col-start-2 row-start-1 self-end sm:col-start-1 sm:self-start"
                        />
                        <Field
                          data-invalid={Boolean(categoryError) || undefined}
                          className="col-start-1 row-start-1 gap-1.5 sm:col-start-2"
                        >
                          <FieldLabel htmlFor={categoryId} className="sm:sr-only">
                            Category
                          </FieldLabel>
                          <Input
                            {...register(`json.skills.${index}.category`)}
                            id={categoryId}
                            placeholder="Ex. Languages"
                            aria-invalid={Boolean(categoryError) || undefined}
                          />
                          <FieldError errors={[categoryError]} />
                        </Field>
                        <Field
                          data-invalid={Boolean(skillsError) || undefined}
                          className="col-span-3 row-start-2 gap-1.5 sm:col-span-1 sm:col-start-3 sm:row-start-1"
                        >
                          <FieldLabel htmlFor={skillsId} className="sm:sr-only">
                            Skills
                          </FieldLabel>
                          <Input
                            {...register(`json.skills.${index}.skills`)}
                            id={skillsId}
                            placeholder="TypeScript, Go, Python, SQL"
                            aria-invalid={Boolean(skillsError) || undefined}
                          />
                          <FieldError errors={[skillsError]} />
                        </Field>
                        <Button
                          type="button"
                          size="icon"
                          className="col-start-3 row-start-1 self-end sm:col-start-4 sm:self-start"
                          variant="destructive"
                          aria-label={`Remove skill category ${index + 1}`}
                          onClick={() => remove(index)}
                        >
                          <Icon icon={Cancel01Icon} />
                        </Button>
                      </div>
                    </Card>
                  </SortableItem>
                );
              })}
            </SortableList>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={fields.length >= MAX_SKILLS}
                onClick={handleAddCategory}
              >
                <Icon icon={Add01Icon} />
                Add Category
              </Button>
            </div>
          </>
        )}
      </FieldSet>
    </FieldGroup>
  );
}

const HIGHLIGHT_FRAMEWORKS = [
  {
    name: 'STAR',
    summary: 'Situation, Task, Action, Result',
    links: [
      {
        label: 'levels.fyi guide',
        href: 'https://www.levels.fyi/blog/applying-star-method-resumes.html',
      },
      {
        label: 'Resume Genius guide',
        href: 'https://resumegenius.com/blog/resume-help/star-method-resume',
      },
    ],
  },
  {
    name: 'XYZ',
    summary: '"Accomplished [X] as measured by [Y], by doing [Z]"',
    links: [
      {
        label: "Google's recruiting team on the X-Y-Z formula",
        href: 'https://www.inc.com/bill-murphy-jr/google-recruiters-say-these-5-resume-tips-including-x-y-z-formula-will-improve-your-odds-of-getting-hired-at-google.html',
      },
      {
        label: 'Eleven Recruiting guide',
        href: 'https://elevenrecruiting.com/create-an-effective-resume-xyz-resume-format/',
      },
    ],
  },
  {
    name: 'CAR',
    summary: 'Challenge, Action, Result',
    links: [
      {
        label: 'Indeed guide',
        href: 'https://ca.indeed.com/career-advice/resumes-cover-letters/challenge-action-result-resume',
      },
      {
        label: 'Top Resume guide',
        href: 'https://www.topresume.com/career-advice/how-to-get-more-results-with-a-car-resume',
      },
    ],
  },
] as const;

function HighlightsTipsPopover() {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="How to write effective highlights"
            className="inline-flex items-center justify-center rounded-sm p-1 -m-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Icon icon={InformationCircleIcon} className="size-4 shrink-0" />
          </button>
        }
      />
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] gap-3">
        <PopoverHeader>
          <PopoverTitle className="text-sm font-semibold">
            How to write effective highlights
          </PopoverTitle>
          <PopoverDescription className="text-xs leading-relaxed">
            Show what you did, how you did it, and the measurable outcome — ideally placing the
            metric early in the sentence for maximum impact. You can use the following bullet
            writing formats.
          </PopoverDescription>
        </PopoverHeader>
        <ul className="flex flex-col gap-2.5 text-xs leading-relaxed text-muted-foreground">
          {HIGHLIGHT_FRAMEWORKS.map((framework) => (
            <li key={framework.name}>
              <span className="font-semibold text-foreground">{framework.name}</span> (
              {framework.summary}):{' '}
              {framework.links.map((link, index) => (
                <span key={link.href}>
                  {index > 0 && ', '}
                  <a
                    href={link.href}
                    className="text-primary underline-offset-4 hover:underline"
                    referrerPolicy="no-referrer"
                    rel="noreferrer"
                    target="_blank"
                  >
                    {link.label}
                  </a>
                </span>
              ))}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const parseMonthDate = (value: unknown): Date | undefined => {
  if (typeof value !== 'string' || !value) {
    return undefined;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return undefined;
  }

  return new Date(parsed.getFullYear(), parsed.getMonth(), 1);
};

const MAX_EXPERIENCE = 20;
const MAX_EDUCATION = 10;
const MAX_PROJECTS = 20;

function ExperienceCard({ index, onRemove }: { index: number; onRemove: () => void }) {
  const {
    register,
    control,
    getValues,
    setValue,
    formState: { errors },
  } = useFormContext();
  const startDate = useWatch({
    control,
    name: `json.experience.${index}.startDate`,
  });
  const endDate = useWatch({
    control,
    name: `json.experience.${index}.endDate`,
  });
  const startMonth = parseMonthDate(startDate);
  const hasStartMonth = !!startMonth;
  const hasEndDate = Boolean(parseMonthDate(endDate));
  const entryErrors = errors.json?.experience?.[index];

  const companyId = resumeFieldId(`json.experience.${index}.company`);
  const titleId = resumeFieldId(`json.experience.${index}.title`);
  const locationId = resumeFieldId(`json.experience.${index}.location`);
  const startDateId = resumeFieldId(`json.experience.${index}.startDate`);
  const endDateId = resumeFieldId(`json.experience.${index}.endDate`);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="min-w-0">
          <Field
            data-invalid={Boolean(entryErrors?.company) || undefined}
            className="w-full max-w-sm"
          >
            <FieldLabel htmlFor={companyId}>Company</FieldLabel>
            <Input
              {...register(`json.experience.${index}.company`)}
              id={companyId}
              placeholder="Ex. Stripe"
              aria-invalid={Boolean(entryErrors?.company) || undefined}
            />
            <FieldError errors={[entryErrors?.company]} />
          </Field>
        </CardTitle>
        <CardAction className="flex items-center gap-1.5">
          <SortableDragHandle size="icon-sm" aria-label={`Reorder experience ${index + 1}`} />
          <Button
            type="button"
            variant="destructive"
            size="icon-sm"
            aria-label={`Remove experience ${index + 1}`}
            onClick={onRemove}
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(entryErrors?.title) || undefined}>
              <FieldLabel htmlFor={titleId}>Job Title</FieldLabel>
              <Input
                {...register(`json.experience.${index}.title`)}
                id={titleId}
                placeholder="Ex. Software Engineer"
                aria-invalid={Boolean(entryErrors?.title) || undefined}
              />
              <FieldError errors={[entryErrors?.title]} />
            </Field>
            <Field data-invalid={Boolean(entryErrors?.location) || undefined}>
              <FieldLabel htmlFor={locationId}>
                Location <span className="font-normal text-muted-foreground">(Optional)</span>
              </FieldLabel>
              <Input
                {...register(`json.experience.${index}.location`)}
                id={locationId}
                placeholder="Ex. San Francisco, CA"
                aria-invalid={Boolean(entryErrors?.location) || undefined}
              />
              <FieldError errors={[entryErrors?.location]} />
            </Field>
          </div>
          <Field data-invalid={Boolean(entryErrors?.highlights) || undefined}>
            <div className="flex items-center gap-1.5">
              <FieldLabel>Highlights</FieldLabel>
              <HighlightsTipsPopover />
            </div>
            <Controller
              name={`json.experience.${index}.highlights`}
              control={control}
              render={({ field, fieldState }) => (
                <>
                  <HighlightsInput
                    fieldName={`json.experience.${index}.highlights`}
                    value={typeof field.value === 'string' ? field.value : ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    invalid={fieldState.invalid}
                    maxHeightClassName="max-h-80"
                  />
                  <FieldError errors={[fieldState.error]} />
                </>
              )}
            />
          </Field>
          <div className="flex flex-col gap-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(entryErrors?.startDate) || undefined}>
                <FieldLabel htmlFor={startDateId}>Start Date</FieldLabel>
                <Controller
                  name={`json.experience.${index}.startDate`}
                  control={control}
                  render={({ field, fieldState }) => (
                    <MonthPicker
                      {...field}
                      id={startDateId}
                      invalid={fieldState.invalid}
                      value={typeof field.value === 'string' ? field.value : undefined}
                      onChange={(nextStartDate) => {
                        field.onChange(nextStartDate);
                        const nextStart = parseMonthDate(nextStartDate);
                        const currentEnd = parseMonthDate(
                          getValues(`json.experience.${index}.endDate`),
                        );
                        if (nextStart && currentEnd && currentEnd.getTime() < nextStart.getTime()) {
                          setValue(`json.experience.${index}.endDate`, '', {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                        }
                      }}
                    />
                  )}
                />
                <FieldError errors={[entryErrors?.startDate]} />
              </Field>
              <Field data-invalid={Boolean(entryErrors?.endDate) || undefined}>
                <FieldLabel htmlFor={endDateId}>
                  End Date <span className="font-normal text-muted-foreground">(Optional)</span>
                </FieldLabel>
                <Controller
                  name={`json.experience.${index}.endDate`}
                  control={control}
                  render={({ field, fieldState }) => (
                    <MonthPicker
                      {...field}
                      id={endDateId}
                      invalid={fieldState.invalid}
                      clearable
                      disabled={!hasStartMonth}
                      placeholder={hasStartMonth ? 'Present' : 'Select start date first'}
                      startMonth={startMonth}
                      value={typeof field.value === 'string' ? field.value : undefined}
                    />
                  )}
                />
                <FieldError errors={[entryErrors?.endDate]} />
              </Field>
            </div>
            {hasStartMonth && !hasEndDate ? (
              <FieldDescription>
                Currently working here — select an end date if you&apos;ve moved on.
              </FieldDescription>
            ) : null}
          </div>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function ExperienceTab() {
  const { fields, append, remove, move } = useFieldArray<ICreateResumeDtoInput, 'json.experience'>({
    name: 'json.experience',
  });

  const handleAddExperience = () => {
    append({
      title: '',
      company: '',
      highlights: '',
      startDate: '',
      endDate: '',
      location: '',
    });
  };

  return (
    <FieldGroup>
      <FieldSet>
        {fields.length === 0 ? (
          <SectionEmptyState
            title="No experience added yet"
            description="Include your company, role, dates, and impact-focused highlights. Drag roles to control their order."
            actionLabel="Add Experience"
            onAction={handleAddExperience}
          />
        ) : (
          <>
            <SortableList
              items={fields.map((field) => field.id)}
              onReorder={move}
              className="gap-6"
            >
              {fields.map((field, index) => (
                <SortableItem key={field.id} id={field.id}>
                  <ExperienceCard index={index} onRemove={() => remove(index)} />
                </SortableItem>
              ))}
            </SortableList>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={fields.length >= MAX_EXPERIENCE}
                onClick={handleAddExperience}
              >
                <Icon icon={Add01Icon} />
                Add Experience
              </Button>
            </div>
          </>
        )}
      </FieldSet>
    </FieldGroup>
  );
}

function EducationTab() {
  const {
    register,
    control,
    formState: { errors },
  } = useFormContext();
  const { fields, append, remove, move } = useFieldArray<ICreateResumeDtoInput, 'json.education'>({
    name: 'json.education',
  });

  const handleAddQualification = () => {
    append({
      degree: '',
      field: '',
      institution: '',
      graduationDate: '',
      specialRemark: undefined,
    });
  };

  return (
    <FieldGroup>
      <FieldSet>
        {fields.length === 0 ? (
          <SectionEmptyState
            title="No education added yet"
            description="Include your institution, degree, field of study, and expected or completed graduation date."
            actionLabel="Add Qualification"
            onAction={handleAddQualification}
          />
        ) : (
          <>
            <SortableList
              items={fields.map((field) => field.id)}
              onReorder={move}
              className="gap-6"
            >
              {fields.map((field, index) => {
                const entryErrors = errors.json?.education?.[index];
                const institutionId = resumeFieldId(`json.education.${index}.institution`);
                const degreeId = resumeFieldId(`json.education.${index}.degree`);
                const fieldOfStudyId = resumeFieldId(`json.education.${index}.field`);
                const gradDateId = resumeFieldId(`json.education.${index}.graduationDate`);
                const remarkId = resumeFieldId(`json.education.${index}.specialRemark`);

                return (
                  <SortableItem key={field.id} id={field.id}>
                    <Card>
                      <CardHeader>
                        <CardTitle className="min-w-0">
                          <Field
                            data-invalid={Boolean(entryErrors?.institution) || undefined}
                            className="w-full max-w-sm"
                          >
                            <FieldLabel htmlFor={institutionId}>Institution</FieldLabel>
                            <Input
                              {...register(`json.education.${index}.institution`)}
                              id={institutionId}
                              placeholder="Ex. Stanford University"
                              aria-invalid={Boolean(entryErrors?.institution) || undefined}
                            />
                            <FieldError errors={[entryErrors?.institution]} />
                          </Field>
                        </CardTitle>
                        <CardAction className="flex items-center gap-1.5">
                          <SortableDragHandle
                            size="icon-sm"
                            aria-label={`Reorder qualification ${index + 1}`}
                          />
                          <Button
                            type="button"
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Remove qualification ${index + 1}`}
                            onClick={() => remove(index)}
                          >
                            <Icon icon={Cancel01Icon} />
                          </Button>
                        </CardAction>
                      </CardHeader>
                      <CardContent>
                        <FieldGroup>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field data-invalid={Boolean(entryErrors?.degree) || undefined}>
                              <FieldLabel htmlFor={degreeId}>Degree</FieldLabel>
                              <Input
                                {...register(`json.education.${index}.degree`)}
                                id={degreeId}
                                placeholder="Ex. Bachelor of Science"
                                aria-invalid={Boolean(entryErrors?.degree) || undefined}
                              />
                              <FieldError errors={[entryErrors?.degree]} />
                            </Field>
                            <Field data-invalid={Boolean(entryErrors?.field) || undefined}>
                              <FieldLabel htmlFor={fieldOfStudyId}>Field of Study</FieldLabel>
                              <Input
                                {...register(`json.education.${index}.field`)}
                                id={fieldOfStudyId}
                                placeholder="Ex. Computer Science"
                                aria-invalid={Boolean(entryErrors?.field) || undefined}
                              />
                              <FieldError errors={[entryErrors?.field]} />
                            </Field>
                          </div>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field data-invalid={Boolean(entryErrors?.graduationDate) || undefined}>
                              <FieldLabel htmlFor={gradDateId}>Graduation Date</FieldLabel>
                              <Controller
                                name={`json.education.${index}.graduationDate`}
                                control={control}
                                render={({ field: gradField, fieldState }) => (
                                  <MonthPicker
                                    {...gradField}
                                    id={gradDateId}
                                    invalid={fieldState.invalid}
                                    value={
                                      typeof gradField.value === 'string'
                                        ? gradField.value
                                        : undefined
                                    }
                                    endMonth={GRADUATION_END_MONTH}
                                  />
                                )}
                              />
                              <FieldError errors={[entryErrors?.graduationDate]} />
                            </Field>
                            <Field data-invalid={Boolean(entryErrors?.specialRemark) || undefined}>
                              <FieldLabel htmlFor={remarkId}>
                                GPA or Special Remark{' '}
                                <span className="font-normal text-muted-foreground">
                                  (Optional)
                                </span>
                              </FieldLabel>
                              <Input
                                {...register(`json.education.${index}.specialRemark`)}
                                id={remarkId}
                                placeholder="3.85/4.0 or 9.2/10"
                                aria-invalid={Boolean(entryErrors?.specialRemark) || undefined}
                              />
                              <FieldDescription>
                                Include only if 3.75/4+ or 9/10+; drop once you have full-time
                                experience unless standout.
                              </FieldDescription>
                              <FieldError errors={[entryErrors?.specialRemark]} />
                            </Field>
                          </div>
                        </FieldGroup>
                      </CardContent>
                    </Card>
                  </SortableItem>
                );
              })}
            </SortableList>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={fields.length >= MAX_EDUCATION}
                onClick={handleAddQualification}
              >
                <Icon icon={Add01Icon} />
                Add Qualification
              </Button>
            </div>
          </>
        )}
      </FieldSet>
    </FieldGroup>
  );
}

function ProjectsTab() {
  const {
    register,
    control,
    formState: { errors },
  } = useFormContext();
  const { fields, append, remove, move } = useFieldArray<ICreateResumeDtoInput, 'json.projects'>({
    name: 'json.projects',
  });

  const handleAddProject = () => {
    append({
      title: '',
      url: '',
      highlights: '',
      technologies: '',
    });
  };

  return (
    <FieldGroup>
      <FieldSet>
        {fields.length === 0 ? (
          <SectionEmptyState
            title="No projects added yet"
            description="Showcase technical projects with measurable outcomes, core stack, and a repository or live URL."
            actionLabel="Add Project"
            onAction={handleAddProject}
          />
        ) : (
          <>
            <SortableList
              items={fields.map((field) => field.id)}
              onReorder={move}
              className="gap-6"
            >
              {fields.map((field, index) => {
                const entryErrors = errors.json?.projects?.[index];
                const titleId = resumeFieldId(`json.projects.${index}.title`);
                const techId = resumeFieldId(`json.projects.${index}.technologies`);
                const urlId = resumeFieldId(`json.projects.${index}.url`);

                return (
                  <SortableItem key={field.id} id={field.id}>
                    <Card>
                      <CardHeader>
                        <CardTitle className="min-w-0">
                          <Field
                            data-invalid={Boolean(entryErrors?.title) || undefined}
                            className="w-full max-w-sm"
                          >
                            <FieldLabel htmlFor={titleId}>Project Title</FieldLabel>
                            <Input
                              {...register(`json.projects.${index}.title`)}
                              id={titleId}
                              placeholder="Ex. Distributed Task Queue"
                              aria-invalid={Boolean(entryErrors?.title) || undefined}
                            />
                            <FieldError errors={[entryErrors?.title]} />
                            <ResumeLintFindings fieldName={`json.projects.${index}.title`} />
                          </Field>
                        </CardTitle>
                        <CardAction className="flex items-center gap-1.5">
                          <SortableDragHandle
                            size="icon-sm"
                            aria-label={`Reorder project ${index + 1}`}
                          />
                          <Button
                            type="button"
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Remove project ${index + 1}`}
                            onClick={() => remove(index)}
                          >
                            <Icon icon={Cancel01Icon} />
                          </Button>
                        </CardAction>
                      </CardHeader>
                      <CardContent>
                        <FieldGroup>
                          <Field data-invalid={Boolean(entryErrors?.highlights) || undefined}>
                            <div className="flex items-center gap-1.5">
                              <FieldLabel>Highlights</FieldLabel>
                              <HighlightsTipsPopover />
                            </div>
                            <Controller
                              name={`json.projects.${index}.highlights`}
                              control={control}
                              render={({ field: highlightField, fieldState }) => (
                                <>
                                  <HighlightsInput
                                    fieldName={`json.projects.${index}.highlights`}
                                    value={
                                      typeof highlightField.value === 'string'
                                        ? highlightField.value
                                        : ''
                                    }
                                    onChange={highlightField.onChange}
                                    onBlur={highlightField.onBlur}
                                    invalid={fieldState.invalid}
                                    maxHeightClassName="max-h-56"
                                    placeholder="Built a real-time collaborative canvas with WebSockets handling 500+ concurrent users."
                                  />
                                  <FieldError errors={[fieldState.error]} />
                                </>
                              )}
                            />
                          </Field>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field data-invalid={Boolean(entryErrors?.technologies) || undefined}>
                              <FieldLabel htmlFor={techId}>
                                Technologies{' '}
                                <span className="font-normal text-muted-foreground">
                                  (Optional)
                                </span>
                              </FieldLabel>
                              <Input
                                {...register(`json.projects.${index}.technologies`)}
                                id={techId}
                                placeholder="Next.js, NestJS, Prisma"
                                aria-invalid={Boolean(entryErrors?.technologies) || undefined}
                              />
                              <FieldError errors={[entryErrors?.technologies]} />
                            </Field>
                            <Field data-invalid={Boolean(entryErrors?.url) || undefined}>
                              <FieldLabel htmlFor={urlId}>
                                URL{' '}
                                <span className="font-normal text-muted-foreground">
                                  (Optional)
                                </span>
                              </FieldLabel>
                              <Input
                                {...register(`json.projects.${index}.url`)}
                                id={urlId}
                                type="url"
                                placeholder="https://github.com/user/project"
                                aria-invalid={Boolean(entryErrors?.url) || undefined}
                              />
                              <FieldError errors={[entryErrors?.url]} />
                            </Field>
                          </div>
                        </FieldGroup>
                      </CardContent>
                    </Card>
                  </SortableItem>
                );
              })}
            </SortableList>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={fields.length >= MAX_PROJECTS}
                onClick={handleAddProject}
              >
                <Icon icon={Add01Icon} />
                Add Project
              </Button>
            </div>
          </>
        )}
      </FieldSet>
    </FieldGroup>
  );
}

function SummaryTab() {
  const {
    register,
    control,
    formState: { errors },
  } = useFormContext();

  const summaryValue = useWatch({ control, name: 'json.summary' });
  const charCount = typeof summaryValue === 'string' ? summaryValue.length : 0;
  const isOverLimit = charCount > SUMMARY_MAX_LENGTH;
  const summaryId = resumeFieldId('json.summary');

  return (
    <FieldGroup>
      <FieldSet>
        <Field data-invalid={Boolean(errors.json?.summary) || isOverLimit || undefined}>
          <div className="flex items-baseline justify-between gap-2">
            <FieldLabel htmlFor={summaryId}>
              Summary <span className="font-normal text-muted-foreground">(Optional)</span>
            </FieldLabel>
            <span
              className={cn(
                'text-xs tabular-nums',
                isOverLimit ? 'font-medium text-destructive' : 'text-muted-foreground',
              )}
            >
              {charCount} / {SUMMARY_MAX_LENGTH}
            </span>
          </div>
          <FieldDescription>
            Best for senior/staff candidates, career changers, or explaining a gap — skip otherwise.
            Keep to 1–2 sentences focused on scope of impact.
          </FieldDescription>
          <Textarea
            className="min-h-40 max-h-64"
            placeholder="Staff backend engineer with 8+ years scaling distributed payment systems across Go and PostgreSQL."
            {...register('json.summary')}
            id={summaryId}
            aria-invalid={Boolean(errors.json?.summary) || isOverLimit || undefined}
          />
          <FieldError errors={[errors.json?.summary]} />
          <ResumeLintFindings fieldName="json.summary" />
        </Field>
      </FieldSet>
    </FieldGroup>
  );
}

const GRADUATION_END_MONTH = new Date(new Date().getFullYear() + 8, 11);

export function ResumeForm({
  type,
  data,
  id,
  mutate,
  jumpTo,
  name,
  onNameChange,
  initialValues,
  hydrationKey,
  onValuesChange,
  onFirstDirty,
  onBeforeSubmit,
  onPublish,
  onSubmitValid,
  autoTriggerValidation,
  footerLeft,
  footerRightExtra,
  submitLabel,
  initialTab,
  stickyOffsetClass,
  formHandleRef,
}: ResumeFormProps) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<string>(
    jumpTo?.tab ?? initialTab ?? TabKeys.PersonalInfo,
  );
  const [handledJump, setHandledJump] = useState(jumpTo);
  const [isScrolled, setIsScrolled] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const [tabsScrollEdges, setTabsScrollEdges] = useState({ left: false, right: false });
  const suppressSubscribeRef = useRef(false);
  const hasFiredFirstDirtyRef = useRef(false);
  const prevHydrationKeyRef = useRef(hydrationKey);
  const triggeredValidationRef = useRef<{ active: boolean; key: string | number | undefined }>({
    active: false,
    key: undefined,
  });
  const onValuesChangeRef = useRef(onValuesChange);
  const onFirstDirtyRef = useRef(onFirstDirty);

  useEffect(() => {
    onValuesChangeRef.current = onValuesChange;
  }, [onValuesChange]);

  useEffect(() => {
    onFirstDirtyRef.current = onFirstDirty;
  }, [onFirstDirty]);

  const updateTabsScrollEdges = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) {
      return;
    }

    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setTabsScrollEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) {
      return;
    }

    updateTabsScrollEdges();

    const observer = new ResizeObserver(updateTabsScrollEdges);
    observer.observe(el);
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }

    return () => observer.disconnect();
  }, [updateTabsScrollEdges]);

  if (jumpTo && jumpTo !== handledJump) {
    setHandledJump(jumpTo);
    setActiveTab(jumpTo.tab);
  }

  useEffect(() => {
    if (!jumpTo) {
      return;
    }

    let frame = 0;
    let attempts = 0;

    const moveToField = () => {
      const bulletTargetId =
        jumpTo.line !== undefined ? resumeBulletFieldId(jumpTo.anchorId, jumpTo.line) : undefined;
      const element =
        (bulletTargetId ? document.getElementById(bulletTargetId) : null) ??
        document.getElementById(jumpTo.anchorId);

      if (!element) {
        if (attempts++ < 10) {
          frame = requestAnimationFrame(moveToField);
        }
        return;
      }

      element.scrollIntoView({ behavior: 'smooth', block: 'center' });

      if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
        element.focus({ preventScroll: true });
        if (bulletTargetId && element.id === bulletTargetId) {
          element.select();
        }
        return;
      }

      const focusable = element.querySelector<HTMLElement>('textarea, input');
      (focusable ?? element).focus({ preventScroll: true });
    };

    frame = requestAnimationFrame(moveToField);
    return () => cancelAnimationFrame(frame);
  }, [jumpTo]);

  const methods = useForm<ICreateResumeDtoInput, unknown, ICreateResumeDto>({
    defaultValues:
      type === 'new'
        ? (initialValues ?? getBlankResumeFormValues())
        : type === 'draft' || type === 'guest'
          ? initialValues
          : (convertNullsToUndefined(data) as ICreateResumeDtoInput),
    mode: 'onBlur',
    resolver: zodResolver(CreateResumeSchema),
  });
  const {
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitting },
    subscribe,
  } = methods;
  const isSubmittingRef = useRef(isSubmitting);
  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);
  const lintFindings = useResumeLint(methods.control);

  useEffect(() => {
    if ((type !== 'draft' && type !== 'guest') || hydrationKey === prevHydrationKeyRef.current) {
      return;
    }

    prevHydrationKeyRef.current = hydrationKey;
    suppressSubscribeRef.current = true;
    try {
      reset(initialValues);
    } finally {
      suppressSubscribeRef.current = false;
    }
  }, [hydrationKey, initialValues, reset, type]);

  useEffect(() => {
    if ((type !== 'draft' && type !== 'guest') || !autoTriggerValidation) {
      return;
    }

    if (
      triggeredValidationRef.current.active &&
      triggeredValidationRef.current.key === hydrationKey
    ) {
      return;
    }

    triggeredValidationRef.current = { active: true, key: hydrationKey };
    void methods.trigger();
  }, [autoTriggerValidation, hydrationKey, methods, type]);

  const onInvalid = useCallback((formErrors: FieldErrors<ICreateResumeDtoInput>) => {
    const jsonErrors = formErrors.json;
    if (!jsonErrors) {
      return;
    }

    const firstErrorTab = tabs.find(([tabKey]) => Boolean(jsonErrors[tabKey]));
    if (firstErrorTab) {
      setActiveTab(firstErrorTab[0]);
    }
  }, []);

  useImperativeHandle(
    formHandleRef,
    () => ({
      appendSummary: (text: string) => {
        const currentRaw = methods.getValues('json.summary');
        const currentSummary = typeof currentRaw === 'string' ? currentRaw : '';
        const result = computeAppendedSummary(currentSummary, text);
        if (result.appended) {
          methods.setValue('json.summary', result.nextSummary, {
            shouldDirty: true,
            shouldValidate: true,
          });
        }
        return result;
      },
      setSummary: (nextSummary: string) => {
        methods.setValue('json.summary', nextSummary, {
          shouldDirty: true,
          shouldValidate: true,
        });
      },
      getValues: () => methods.getValues(),
      getActiveTab: () => activeTab,
      isDirty: () => isDirty,
      validateAndGetValues: () =>
        new Promise<ICreateResumeDto | null>((resolve) => {
          void handleSubmit(
            (validData) => {
              resolve(validData);
            },
            (formErrors) => {
              onInvalid(formErrors);
              resolve(null);
            },
          )();
        }),
    }),
    [activeTab, handleSubmit, isDirty, methods, onInvalid],
  );

  useEffect(() => {
    if (type === 'edit') {
      return;
    }

    const callback = subscribe({
      formState: {
        values: true,
      },
      callback: ({ values }) => {
        if (suppressSubscribeRef.current) {
          return;
        }

        if (type === 'new' && !hasFiredFirstDirtyRef.current) {
          hasFiredFirstDirtyRef.current = true;
          onFirstDirtyRef.current?.(values);
        }

        onValuesChangeRef.current?.(values);
      },
    });

    return () => {
      callback();
    };
  }, [subscribe, type]);

  useEffect(() => {
    if ((type === 'new' || type === 'draft' || type === 'guest') && name !== undefined) {
      if (name !== methods.getValues('name')) {
        suppressSubscribeRef.current = true;
        try {
          methods.setValue('name', name, { shouldValidate: true });
        } finally {
          suppressSubscribeRef.current = false;
        }
      }
    }
  }, [methods, name, type]);

  const onSubmit: SubmitHandler<ICreateResumeDto> = async (formData, event) => {
    event?.preventDefault();

    try {
      if (type === 'guest') {
        await onSubmitValid(formData);
        return;
      }

      if (type === 'draft') {
        await onPublish(formData);
        return;
      }

      if (type === 'new') {
        onBeforeSubmit?.();
        const { id: createdId } = await api
          .post('/resumes', {
            json: formData,
          })
          .json<Resume>();

        await navigate(`/resumes/${createdId}`);
        return;
      }

      await api.patch(`/resumes/${id}`, {
        json: formData,
      });

      reset(formData);
      toast.add({
        type: 'success',
        title: 'Resume updated',
      });
      mutate();
    } catch (error) {
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    }
  };

  useEffect(() => {
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Enter' ||
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey
      ) {
        return;
      }

      const form = formRef.current;
      if (!form?.offsetParent || form.closest('[hidden]')) {
        return;
      }

      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) {
        if (form.contains(activeElement)) {
          return;
        }

        if (
          activeElement.closest('[role="dialog"], [role="alertdialog"]') ||
          activeElement instanceof HTMLInputElement ||
          activeElement instanceof HTMLTextAreaElement ||
          activeElement instanceof HTMLSelectElement ||
          activeElement.isContentEditable
        ) {
          return;
        }
      }

      event.preventDefault();
      if (!event.repeat && !isSubmittingRef.current) {
        form.requestSubmit();
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, []);

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
      return;
    }

    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      event.preventDefault();
      if (!event.repeat && !isSubmitting) {
        event.currentTarget.requestSubmit();
      }
      return;
    }

    if (
      event.target instanceof HTMLInputElement &&
      !['button', 'submit', 'reset'].includes(event.target.type)
    ) {
      event.preventDefault();
    }
  };

  return (
    <FormProvider {...methods}>
      <resumeLintContext.Provider value={lintFindings}>
        <form
          ref={formRef}
          onKeyDown={handleFormKeyDown}
          onSubmit={(event) => {
            void handleSubmit(onSubmit, onInvalid)(event);
          }}
          className="flex flex-col gap-6 grow"
        >
          <Tabs
            className="gap-8 grow"
            value={activeTab}
            onValueChange={(value) => setActiveTab(String(value))}
          >
            <div
              className={cn(
                "sticky z-[9] w-full before:content-[''] before:w-[calc(100%+24px)] before:bg-background before:border-b before:absolute before:-left-3 before:bottom-0 before:z-[-1] before:transition-[border-color,box-shadow] before:duration-200",
                stickyOffsetClass ??
                  (type === 'edit'
                    ? 'top-[8.25rem] md:top-32 before:-top-[8.25rem] md:before:-top-32'
                    : 'top-[5.25rem] md:top-20 before:-top-[5.25rem] md:before:-top-20'),
                isScrolled
                  ? 'before:border-border before:shadow-sm before:shadow-black/5 dark:before:shadow-black/25'
                  : 'before:border-transparent before:shadow-none',
              )}
            >
              <div className="relative w-full">
                <div
                  ref={tabsScrollRef}
                  onScroll={updateTabsScrollEdges}
                  className="overflow-x-auto w-full"
                >
                  <TabsList variant={'line'}>
                    {tabs.map(([tabKey, tabLabel]) => {
                      const hasError = Boolean(errors.json?.[tabKey]);
                      return (
                        <TabsTrigger key={tabKey} value={tabKey}>
                          {hasError && (
                            <Icon
                              icon={AlertCircleIcon}
                              aria-hidden
                              className="size-3.5 text-destructive"
                            />
                          )}
                          <span>{tabLabel}</span>
                          {hasError && <span className="sr-only"> (has validation errors)</span>}
                        </TabsTrigger>
                      );
                    })}
                  </TabsList>
                </div>
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-background via-background/80 to-transparent transition-opacity duration-200',
                    tabsScrollEdges.left ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background via-background/80 to-transparent transition-opacity duration-200',
                    tabsScrollEdges.right ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </div>
            </div>
            <TabsContent value={TabKeys.PersonalInfo}>
              <PersonalInfoTab />
            </TabsContent>
            <TabsContent value={TabKeys.Skills}>
              <SkillsTab />
            </TabsContent>
            <TabsContent value={TabKeys.Experience}>
              <ExperienceTab />
            </TabsContent>
            <TabsContent value={TabKeys.Education}>
              <EducationTab />
            </TabsContent>
            <TabsContent value={TabKeys.Projects}>
              <ProjectsTab />
            </TabsContent>
            <TabsContent value={TabKeys.Summary}>
              <SummaryTab />
            </TabsContent>
          </Tabs>
          <div className="flex justify-between items-center gap-4 self-end sticky bottom-0 py-4 z-10 w-full before:content-[''] before:w-[calc(100%+24px)] before:bg-background before:border-t before:border-border before:absolute before:-left-3 before:h-full before:top-0 before:z-[-1]">
            <div className="flex items-center gap-2 min-w-0">
              {type === 'draft' || type === 'new' || type === 'guest' ? footerLeft : null}
              {type === 'edit' && isDirty && (
                <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <span
                    aria-hidden
                    className="size-1.5 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400"
                  />
                  Unsaved changes
                </span>
              )}
            </div>
            <div className="flex gap-2 items-center shrink-0">
              {type === 'new' && (
                <Button
                  type="reset"
                  disabled={isSubmitting}
                  onClick={() => {
                    suppressSubscribeRef.current = true;
                    try {
                      reset(getBlankResumeFormValues());
                    } finally {
                      suppressSubscribeRef.current = false;
                    }
                    if (name !== DEFAULT_RESUME_NAME) {
                      onNameChange?.(DEFAULT_RESUME_NAME);
                    }
                  }}
                  variant="secondary"
                >
                  Reset
                </Button>
              )}
              {type === 'new' || type === 'draft' || type === 'guest' ? footerRightExtra : null}
              <Button variant="default" type="submit" disabled={isSubmitting}>
                {isSubmitting && <Spinner className="size-4" />}
                {isSubmitting
                  ? type === 'edit'
                    ? 'Updating...'
                    : type === 'guest'
                      ? 'Analysing...'
                      : 'Saving...'
                  : (submitLabel ??
                    (type === 'new'
                      ? 'Save'
                      : type === 'draft'
                        ? 'Save Resume'
                        : type === 'guest'
                          ? 'Analyse'
                          : 'Update'))}
              </Button>
            </div>
          </div>
        </form>
      </resumeLintContext.Provider>
    </FormProvider>
  );
}
