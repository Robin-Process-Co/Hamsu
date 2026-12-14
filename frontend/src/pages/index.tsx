import type { GetServerSideProps } from "next";

/** Default entry sends users to the main-plane auth login for the active locale. */
export const getServerSideProps: GetServerSideProps = async () => {
  return {
    redirect: {
      destination: "/auth/login",
      permanent: false,
    },
  };
};

export default function Home() {
  return null;
}
