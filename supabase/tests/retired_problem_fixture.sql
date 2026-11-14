-- Local test runner only: create historical data BEFORE the retirement migration.
INSERT INTO auth.users(id, raw_user_meta_data)
VALUES ('50000000-0000-0000-0000-000000000001', '{"username":"retired_problem_host"}');

INSERT INTO public.problems(id, title, description, difficulty, time_limit_ms)
VALUES ('c3bb1607-5713-4796-a789-cde5758a84bd', 'Even or Odd', 'Historical fixture', 1, 2000);

INSERT INTO public.problem_test_cases(problem_id, input, expected_output, is_sample)
VALUES ('c3bb1607-5713-4796-a789-cde5758a84bd', '0', 'Even', FALSE);

INSERT INTO public.matches(id, problem_id, player1_id, status, match_time_limit_seconds, ended_at)
VALUES ('50000000-0000-0000-0000-000000000002',
        'c3bb1607-5713-4796-a789-cde5758a84bd',
        '50000000-0000-0000-0000-000000000001', 'finished', 900, now());
