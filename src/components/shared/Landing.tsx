import { Link } from "react-router";
import Logo from "../ui/Logo";

export default function Landing() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center ">
      <Logo className="mb-8" />
      <div className="max-w-7xl text-center px-6 flex flex-col items-center justify-center">
        <span className="inline-block px-3 py-1 mb-4 text-sm font-semibold text-green-700 bg-green-100 rounded-full">
          Support made simple
        </span>
        <h1 className="text-4xl uppercase font-bold tracking-tight sm:text-4xl">
          Your support requests, all in one place.
        </h1>
        <p className="mt-4 text-lg text-black/80">
          Get help, track progress, and stay informed every step of the way.
        </p>
        <p className="mt-4 text-black/70">
          Submit a request in minutes. Follow updates from our support team.
          Find every conversation and solution in one convenient place.
        </p>
        <div className="mt-8 flex flex-col w-4/5 sm:flex-row gap-4 justify-center">
          <Link
            to="/register"
            className="px-6 py-2 rounded-md bg-blue-950 text-white font-medium hover:bg-blue-800 transition-colors"
          >
            Get Started
          </Link>
          <Link
            to="/login"
            className="px-6 py-2 rounded-md border border-blue-950 font-medium hover:bg-gray-800 hover:text-white transition-colors"
          >
            Login
          </Link>
        </div>
        <p className="text-sm mt-2 text-black/60">
          Already have an account? Log in to continue.
        </p>
      </div>
    </div>
  );
}
