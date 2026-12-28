function getUserName(user) {
  return user?.profile?.name || 'Guest';
}