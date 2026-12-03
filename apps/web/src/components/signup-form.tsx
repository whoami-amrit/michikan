import { zodResolver } from '@hookform/resolvers/zod';
import { Loading03Icon } from '@hugeicons/core-free-icons';
import ky from 'ky';
import { FieldErrors, FormProvider, SubmitHandler, useForm, useFormContext } from 'react-hook-form';
import { NavLink, useNavigate } from 'react-router';
import { ISignupDto, SignupSchema } from 'shared';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { toast } from '@/components/ui/toast';
import { API_PREFIX, getErrorToastContent, resetCurrentUser } from '@/lib/utils';

function PersonalInfo({ errors }: { errors: FieldErrors<ISignupDto> }) {
  const { register } = useFormContext<ISignupDto>();

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="name">Full Name</FieldLabel>
        <Input {...register('userInfo.name')} placeholder="John Doe" />
        <FieldError errors={[errors.userInfo?.name]} />
      </Field>
      <Field>
        <FieldLabel htmlFor="email">Email</FieldLabel>
        <Input {...register('userInfo.email')} placeholder="me@example.com" />
        {errors.userInfo?.email ? (
          <FieldError errors={[errors.userInfo.email]} />
        ) : (
          <FieldDescription>
            We&apos;ll use this to contact you. We will not share your email with anyone else.
          </FieldDescription>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <PasswordInput {...register('password')} />
        {errors.password ? (
          <FieldError errors={[errors.password]} />
        ) : (
          <FieldDescription>
            Use 8-16 characters including uppercase, lowercase, a number, and a special symbol
          </FieldDescription>
        )}
      </Field>
    </FieldGroup>
  );
}

export function SignupForm() {
  const methods = useForm<ISignupDto>({
    mode: 'onBlur',
    resolver: zodResolver(SignupSchema),
  });
  const {
    handleSubmit,
    formState: { errors, isSubmitting },
  } = methods;

  const navigate = useNavigate();

  const onSubmit: SubmitHandler<ISignupDto> = async (data) => {
    try {
      await ky.post(`${API_PREFIX}/auth/signup`, { json: data });
      await resetCurrentUser();
      await navigate('/verify-email');
    } catch (error) {
      toast.add({
        type: 'error',
        ...getErrorToastContent(error),
      });
    }
  };

  return (
    <FormProvider {...methods}>
      <form
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
        onSubmit={handleSubmit(onSubmit)}
        className="flex flex-col gap-6"
      >
        <FieldGroup>
          <div className="flex flex-col items-center gap-1 text-center">
            <h1 className="text-2xl font-bold">Create your account</h1>
            <p className="text-sm text-balance text-muted-foreground">
              Fill in the form below to create your account
            </p>
          </div>

          <PersonalInfo errors={errors} />

          <Field>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Icon icon={Loading03Icon} className="size-4 animate-spin" />}
              Create Account
            </Button>
            <FieldDescription className="px-6 text-center text-xs">
              By creating an account, you agree to our{' '}
              <a href="https://www.michikan.dev/terms" target="_blank" rel="noopener noreferrer">
                Terms of Service
              </a>
              ,{' '}
              <a href="https://www.michikan.dev/privacy" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>
              , and{' '}
              <a href="https://www.michikan.dev/refund" target="_blank" rel="noopener noreferrer">
                Refund Policy
              </a>
              .
            </FieldDescription>
            <FieldDescription className="px-6 text-center">
              Already have an account? <NavLink to="/login">Log in</NavLink>
            </FieldDescription>
          </Field>
        </FieldGroup>
      </form>
    </FormProvider>
  );
}
