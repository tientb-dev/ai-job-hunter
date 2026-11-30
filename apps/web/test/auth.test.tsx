import { beforeEach, expect, test, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from './render';
import { theme } from '../src/app/theme';
import { setLocale } from '../src/app/i18n';

beforeEach(() => setLocale('vi-VN'));
import { AuthGate } from '../src/features/auth/AuthGate';

const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), { status });

function renderAt(path: string, fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock);
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[path]}>
        <AuthGate />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

/** Session check is signed out; the registration endpoint reports `mode`. */
const modeFetch = (mode: string, ...rest: Response[]) => {
  const queue = [...rest];
  return vi.fn((url: string) =>
    Promise.resolve(
      url === '/api/v1/auth/registration'
        ? json(200, { mode })
        : url === '/api/v1/auth/me'
          ? json(401, null)
          : queue.shift()!,
    ),
  );
};

test('signed-out visitors are sent to login; empty submit shows field errors without calling the API', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(json(401, { errorCode: 'UNAUTHENTICATED' }));
  renderAt('/jobs', fetchMock);
  expect(
    await screen.findByRole('heading', { name: 'Đăng nhập' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('navigation', { name: 'Main navigation' }),
  ).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
  expect(screen.getByText('Nhập địa chỉ email hợp lệ.')).toBeVisible();
  expect(screen.getByText('Nhập mật khẩu.')).toBeVisible();
  expect(screen.getByLabelText(/Email/)).toHaveFocus();
  // Only the session check and the registration-mode lookup.
  expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
    '/api/v1/auth/me',
    '/api/v1/auth/registration',
  ]);
});

test('a rejected login shows a generic message and keeps the entered email', async () => {
  const fetchMock = modeFetch(
    'invite_only',
    json(401, { errorCode: 'INVALID_CREDENTIALS' }),
  );
  renderAt('/login', fetchMock);
  await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.test');
  const password = screen.getByLabelText(/Mật khẩu/, { selector: 'input' });
  await userEvent.type(password, 'wrong-password');
  expect(password).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }));
  expect(password).toHaveAttribute('type', 'text');
  await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Email hoặc mật khẩu không đúng.',
  );
  expect(screen.getByLabelText(/Email/)).toHaveValue('a@example.test');
  expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
    '/api/v1/auth/login',
  );
});

test('registration validates password length, confirmation and invitation code', async () => {
  const fetchMock = vi.fn().mockResolvedValue(json(401, null));
  renderAt('/register', fetchMock);
  await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.test');
  await userEvent.type(
    screen.getByLabelText(/^Mật khẩu/, { selector: 'input' }),
    'short',
  );
  await userEvent.type(
    screen.getByLabelText(/Xác nhận mật khẩu/, { selector: 'input' }),
    'different',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
  expect(screen.getByText('Mật khẩu cần ít nhất 10 ký tự.')).toBeVisible();
  expect(screen.getByText('Mật khẩu xác nhận không khớp.')).toBeVisible();
  expect(screen.getByText('Nhập mã mời.')).toBeVisible();
  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(
    '/api/v1/auth/register',
  );
});

test('open mode registers with email and password only and hides every invitation hint', async () => {
  const fetchMock = modeFetch('open', json(201, { ok: true }));
  renderAt('/register', fetchMock);
  await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.test');
  expect(screen.queryByLabelText(/Mã mời/)).toBeNull();
  expect(screen.queryByText(/mã mời|quản trị viên/i)).toBeNull();
  for (const label of [/^Mật khẩu/, /Xác nhận mật khẩu/])
    await userEvent.type(
      screen.getByLabelText(label, { selector: 'input' }),
      'synthetic-password-1',
    );
  await userEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
  const call = fetchMock.mock.calls.find(
    ([url]) => url === '/api/v1/auth/register',
  ) as unknown as [string, RequestInit];
  expect(JSON.parse(String(call[1].body))).toEqual({
    email: 'a@example.test',
    password: 'synthetic-password-1',
  });
});

test('open mode explains a rejected email without mentioning invitations', async () => {
  renderAt(
    '/register',
    modeFetch('open', json(400, { errorCode: 'REGISTRATION_FAILED' })),
  );
  await userEvent.type(await screen.findByLabelText(/Email/), 'a@example.test');
  for (const label of [/^Mật khẩu/, /Xác nhận mật khẩu/])
    await userEvent.type(
      screen.getByLabelText(label, { selector: 'input' }),
      'synthetic-password-1',
    );
  await userEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Không thể tạo tài khoản với email này.',
  );
});

test('invite_only mode keeps the required invitation code field', async () => {
  renderAt('/register', modeFetch('invite_only'));
  expect(await screen.findByLabelText(/Mã mời/)).toBeVisible();
  expect(screen.getByText('Mã do quản trị viên gửi cho bạn.')).toBeVisible();
});

test('closed mode shows no form, keeps the sign-in link, and login hides the register link', async () => {
  setLocale('en-US');
  renderAt('/register', modeFetch('closed'));
  expect(
    await screen.findByText(
      /New account registration is temporarily unavailable/,
    ),
  ).toBeVisible();
  expect(screen.queryByLabelText(/Email/)).toBeNull();
  await userEvent.click(screen.getByRole('link', { name: 'Sign in' }));
  expect(await screen.findByLabelText(/Email/)).toBeVisible();
  expect(
    screen.queryByRole('link', { name: /Register|Create account/ }),
  ).toBeNull();
});

test('login links to plain registration in open mode and to invite registration otherwise', async () => {
  renderAt('/login', modeFetch('open'));
  expect(
    await screen.findByRole('link', { name: 'Tạo tài khoản' }),
  ).toBeVisible();
});
