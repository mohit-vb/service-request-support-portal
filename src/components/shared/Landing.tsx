import { Link } from 'react-router'

export default function Landing() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-white">
      <div className="max-w-xl px-6 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
          Service Request &amp; Support Portal
        </h1>
        <p className="mt-4 text-lg text-gray-600">
          Submit, track, and manage service requests and support tickets in one place.
        </p>
        <div className="mt-10 flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            to="/login"
            className="px-6 py-2 rounded-md border border-blue-600 text-blue-600 font-medium hover:bg-blue-50 transition-colors"
          >
            Login
          </Link>
          <Link
            to="/register"
            className="px-6 py-2 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors"
          >
            Register
          </Link>
        </div>
      </div>
    </div>
  )
}
