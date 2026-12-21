import { createContext, useContext } from 'react';
import { IUserResponse } from 'shared';

export const userContext = createContext<IUserResponse | null>(null);

export const useUserContext = () => useContext(userContext);
