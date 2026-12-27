import { useState, type FormEvent } from "react";
import { Navigate, Link } from "react-router";
import { useAuth, dashboardPathFor } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import AuthLoading from "@/components/protected/AuthLoading";

function mapAuthError(message: string | null): string | null {
  if (!message) return null;
  const lower = message.toLowerCase();
  if (
    lower.includes("duplicate email") ||
    lower.includes("already registered")
  ) {
    return "An account with this email already exists. Try signing in.";
  }
  if (lower.includes("password")) {
    return "The password does not meet the requirements or is too weak.";
  }
  if (lower.includes("invalid email")) {
    return "Please enter a valid email address.";
  }
  return message;
}

export default function Register() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [needsEmailConfirmation, setNeedsEmailConfirmation] = useState(false);
  const { signUp, user, profile, loading } = useAuth();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const result = await signUp(name.trim(), email.trim(), password);
    setSubmitting(false);

    if (result.error) {
      setError(mapAuthError(result.error));
      return;
    }
    if (result.needsEmailConfirmation) {
      setNeedsEmailConfirmation(true);
    }
    // If a session was created, the auth context updates and the redirect below
    // sends the new customer to /customer.
  }

  if (loading) return <AuthLoading />;
  if (user && profile) {
    return <Navigate to={dashboardPathFor(profile.role)} replace />;
  }
  if (needsEmailConfirmation) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
          <h2 className="mb-2 text-2xl font-bold text-gray-900">
            Check your email
          </h2>
          <p className="text-gray-600">
            We sent a confirmation link to{" "}
            <span className="font-medium">{email}</span>. Confirm your email,
            then sign in.
          </p>
          <div className="mt-6">
            <Link to="/login">
              <Button variant="outline" className="w-full">
                Go to login
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
        <h2 className="mb-2 text-center text-2xl font-bold text-gray-900">
          Register
        </h2>
        <p className="mb-6 text-center text-sm text-gray-500">
          Your account is created as a customer. Role is assigned by the system.
        </p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              className="block text-sm font-medium text-gray-700"
              htmlFor="name"
            >
              Full name
            </label>
            <input
              id="name"
              type="text"
              required
              autoComplete="name"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div>
            <label
              className="block text-sm font-medium text-gray-700"
              htmlFor="email"
            >
              Email address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div>
            <label
              className="block text-sm font-medium text-gray-700"
              htmlFor="password"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="new-password"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="w-full py-2 cursor-pointer"
            disabled={submitting}
          >
            {submitting ? "Creating account…" : "Create account"}
          </Button>
          <p className="mt-6 text-center text-sm text-gray-600">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-medium text-blue-600 hover:text-blue-500"
            >
              Login
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
